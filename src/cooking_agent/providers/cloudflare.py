"""Cloudflare Workers AI through its Chat Completions API."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import AsyncIterator
from uuid import uuid4

import httpx
from pydantic import ValidationError

from .base import LLMEvent, MediaPart, Message, M, TextDelta, ToolCall, ToolCallEvent, ToolSpec, TurnComplete

DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it"


def _messages(system: str, history: list[Message]) -> list[dict]:
    messages = [{"role": "system", "content": system}]
    for pos, msg in enumerate(history):
        if msg.role == "tool":
            continue  # included immediately after the corresponding assistant tool call
        message = {"role": msg.role, "content": msg.text}
        if msg.role == "assistant" and msg.tool_calls:
            results = history[pos + 1].tool_results if pos + 1 < len(history) else []
            if len(results) == len(msg.tool_calls):
                tool_calls = []
                tool_messages = []
                for index, (call, result) in enumerate(zip(msg.tool_calls, results)):
                    call_id = call.id or f"call_history_{pos}_{index}"
                    tool_calls.append({"id": call_id, "type": "function", "function": {
                        "name": call.name, "arguments": json.dumps(call.args, ensure_ascii=False),
                    }})
                    tool_messages.append({"role": "tool", "tool_call_id": call_id,
                                          "content": json.dumps(result.result, ensure_ascii=False)})
                messages.append(message | {"tool_calls": tool_calls})
                messages.extend(tool_messages)
                continue
        if msg.text:
            messages.append(message)
    return messages


@dataclass
class _ToolDelta:
    id: str = ""
    name: str = ""
    arguments: str = ""

    def add(self, part: dict) -> None:
        function = part.get("function") or {}
        self.id += part.get("id") or ""
        self.name += function.get("name") or ""
        args = function.get("arguments")
        if isinstance(args, dict):
            self.arguments = json.dumps(args)
        elif args:
            self.arguments += args

    def complete(self) -> ToolCall:
        args = json.loads(self.arguments or "{}")
        if not self.name or not isinstance(args, dict):
            raise RuntimeError("Workers AI returned an invalid tool call.")
        return ToolCall(self.name, args, self.id or f"call_{uuid4().hex}")


def _choice(payload: dict) -> dict:
    if payload.get("error") or payload.get("success") is False:
        raise RuntimeError("Workers AI returned an inference error.")
    choices = (payload.get("result") or payload).get("choices") or []
    return choices[0] if choices else {}


class CloudflareLLM:
    name = "cloudflare"
    tool_history = True

    def __init__(self, account_id: str, api_token: str, model: str = DEFAULT_MODEL,
                 *, transport: httpx.AsyncBaseTransport | None = None):
        if not re.fullmatch(r"[a-fA-F0-9]{32}", account_id) or not api_token:
            raise ValueError("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN for Workers AI.")
        self.url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1/chat/completions"
        self._token = api_token
        self.model = model
        self._transport = transport

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(headers={"Authorization": f"Bearer {self._token}"},
                                 timeout=httpx.Timeout(60, connect=8), transport=self._transport)

    def _payload(self, messages: list[dict], **options) -> dict:
        body = {"model": self.model, "messages": messages, "temperature": 0.3, **options}
        if self.model.startswith("@cf/google/gemma-4"):
            body["chat_template_kwargs"] = {"enable_thinking": False}
        return body

    async def _round(self, body: dict) -> AsyncIterator[dict]:
        async with self._client() as client, client.stream("POST", self.url, json=body) as response:
            response.raise_for_status()
            if "text/event-stream" not in response.headers.get("content-type", ""):
                await response.aread()
                yield _choice(response.json()).get("message") or {}
                return
            finished = False
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    finished = True
                    break
                choice = _choice(json.loads(data))
                if choice.get("finish_reason") == "length":
                    raise RuntimeError("Workers AI hit the response length limit.")
                if choice.get("finish_reason"):
                    finished = True
                if choice.get("delta"):
                    yield choice["delta"]
            if not finished:
                raise RuntimeError("Workers AI closed the response before completing it.")

    async def stream(self, system: str, history: list[Message], tools: list[ToolSpec]) -> AsyncIterator[LLMEvent]:
        body = self._payload(_messages(system, history), stream=True, max_completion_tokens=768)
        if tools:
            body["tools"] = [{"type": "function", "function": {"name": tool.name,
                             "description": tool.description, "parameters": tool.parameters}} for tool in tools]
        text = []
        pending: dict[int, _ToolDelta] = {}
        async for delta in self._round(body):
            if content := delta.get("content"):
                text.append(content)
                yield TextDelta(content)
            for index, part in enumerate(delta.get("tool_calls") or []):
                pending.setdefault(part.get("index", index), _ToolDelta()).add(part)
        calls = [pending[index].complete() for index in sorted(pending)]
        for call in calls:
            yield ToolCallEvent(call)
        yield TurnComplete(Message("assistant", "".join(text), calls))

    async def generate_structured(self, prompt: str, schema: type[M], media: list[MediaPart] | None = None) -> M:
        if media:
            from ..recipe_import import RecipeImportError

            raise RecipeImportError("Reading photos, PDFs and recordings needs Gemini: set GEMINI_API_KEY in .env.")
        structure = json.dumps(schema.model_json_schema(), ensure_ascii=False)
        messages = [{"role": "system", "content": f"Return only a JSON object matching this schema:\n{structure}"},
                    {"role": "user", "content": prompt}]
        async with self._client() as client:
            for attempt in range(2):
                body = self._payload(messages, stream=False, response_format={"type": "json_object"},
                                     max_completion_tokens=4096)
                response = await client.post(self.url, json=body)
                response.raise_for_status()
                raw = (_choice(response.json()).get("message") or {}).get("content") or ""
                try:
                    return schema.model_validate_json(raw)
                except ValidationError:
                    if attempt == 0:
                        messages[-1]["content"] = f"{prompt}\n\nThe previous response did not match the schema. Try again."
        raise RuntimeError(f"Workers AI did not return a valid {schema.__name__}.")
