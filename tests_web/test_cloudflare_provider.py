import json

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import BaseModel

from cooking_agent.config import Settings, make_llm
from cooking_agent.providers.base import Message, TextDelta, ToolCallEvent, ToolResult, ToolSpec, TurnComplete
from cooking_agent.providers.cloudflare import DEFAULT_MODEL, CloudflareLLM
from cooking_web.app import create_app
from cooking_web.providers import build_providers, new_stt
from cooking_web.settings import WebSettings
from _helpers import recipe
from test_kitchen_app import H, signup, socket


def _sse(*chunks: dict, done: bool = True) -> httpx.Response:
    body = "".join(f"data: {json.dumps(chunk)}\n\n" for chunk in chunks)
    if done:
        body += "data: [DONE]\n\n"
    return httpx.Response(200, headers={"Content-Type": "text/event-stream"}, text=body)


def _provider(handler):
    return CloudflareLLM("a" * 32, "fake-token", transport=httpx.MockTransport(handler))


async def test_cloudflare_stream_assembles_tool_fragments_and_sends_result():
    history = [Message("user", "Read my pantry")]
    requests = []

    def handle(request):
        assert request.url.path.endswith("/ai/v1/chat/completions")
        assert request.headers["authorization"] == "Bearer fake-token"
        body = json.loads(request.content)
        requests.append(body)
        assert body["model"] == DEFAULT_MODEL
        assert body["chat_template_kwargs"] == {"enable_thinking": False}
        if len(requests) == 1:
            assert body["tools"][0]["function"]["name"] == "list_pantry"
            return _sse({"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "call_123", "function": {
                "name": "list_pantry", "arguments": '{"include'}}]}}]},
                        {"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {
                            "arguments": '_usual":true}'}}]}, "finish_reason": "tool_calls"}]})
        assert body["messages"][-2]["tool_calls"][0]["id"] == "call_123"
        assert body["messages"][-1]["tool_call_id"] == "call_123"
        assert json.loads(body["messages"][-1]["content"]) == {"items": ["rice"]}
        return _sse({"choices": [{"delta": {"reasoning_content": "internal", "content": "You have "}}]},
                    {"choices": [{"delta": {"content": "rice."}, "finish_reason": "stop"}]})

    llm = _provider(handle)
    tools = [ToolSpec("list_pantry", "Check the saved pantry", {"type": "object"})]
    events = [event async for event in llm.stream("You are Chef", history, tools)]
    assert isinstance(events[0], ToolCallEvent)
    assert events[0].call.args == {"include_usual": True}
    assert isinstance(events[-1], TurnComplete)
    history.extend([events[-1].message, Message("tool", tool_results=[ToolResult("list_pantry", {"items": ["rice"]}, "call_123")])])
    reply = [event async for event in llm.stream("You are Chef", history, tools)]
    assert reply[:2] == [TextDelta("You have "), TextDelta("rice.")]
    assert reply[-1].message.text == "You have rice."


async def test_cloudflare_rejects_unfinished_tool_stream():
    def handle(_):
        return _sse({"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {
            "name": "start_timer", "arguments": "{}"}}]}}]}, done=False)

    with pytest.raises(RuntimeError, match="before completing"):
        assert not [event async for event in _provider(handle).stream("Chef", [], [])]


async def test_cloudflare_validates_structured_output_before_returning_it():
    class RecipeResult(BaseModel):
        title: str
        servings: int

    requests = []

    def handle(request):
        body = json.loads(request.content)
        assert body["response_format"] == {"type": "json_object"}
        assert '"servings"' in body["messages"][0]["content"]
        requests.append(body)
        result = {"title": "Rice"} if len(requests) == 1 else {"title": "Rice", "servings": 2}
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(result)}}]})

    assert await _provider(handle).generate_structured("Make rice for two", RecipeResult) == RecipeResult(title="Rice", servings=2)
    assert len(requests) == 2


def test_selecting_cloudflare_preserves_deepgram(monkeypatch):
    monkeypatch.setenv("LLM_PROVIDER", "cloudflare")
    monkeypatch.setenv("CLOUDFLARE_ACCOUNT_ID", "a" * 32)
    monkeypatch.setenv("CLOUDFLARE_API_TOKEN", "fake-token")
    monkeypatch.setenv("DEEPGRAM_API_KEY", "fake-deepgram-key")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    ps = build_providers(WebSettings(mode="live", agent=Settings.from_env()))
    assert ps.llm.model == DEFAULT_MODEL
    assert ps.info["llm"].name == "cloudflare" and ps.info["llm"].runs == "cloud"
    assert ps.info["stt"].name == ps.info["tts"].name == "deepgram"
    monkeypatch.delenv("CLOUDFLARE_API_TOKEN")
    with pytest.raises(ValueError, match="CLOUDFLARE_API_TOKEN"):
        make_llm(Settings(llm="cloudflare"))


def test_chef_runs_saved_recipe_and_timer_without_cloudflare_credentials(monkeypatch):
    for key in ("LLM_PROVIDER", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_API_TOKEN", "GEMINI_API_KEY"):
        monkeypatch.delenv(key, raising=False)
    monkeypatch.setenv("DEEPGRAM_API_KEY", "fake-deepgram-key")
    settings = WebSettings(mode="live", db_path=":memory:", agent=Settings.from_env())
    dish = recipe("Tomato Rice", 2, ["1 cup rice"], ["Cook the rice."])
    with TestClient(create_app(settings), headers=H) as client:
        signup(client, "chef@example.test")
        config = client.get("/api/config").json()
        assert config["llm"]["name"] == "cloudflare" and not config["llm"]["available"]
        assert config["stt"]["name"] == config["tts"]["name"] == "deepgram"
        saved = client.post("/api/recipes", json={"recipe": dish.model_dump()}).raise_for_status().json()
        cook = client.post("/api/cooks", json={"recipe_id": saved["id"]}).raise_for_status().json()
        with socket(client, cook_id=cook["id"]) as ws:
            assert ws.action("start_cooking")["ok"]
            assert ws.action("timer_start", {"name": "rice", "seconds": 90})["ok"]
            ws.say("What makes cooking relaxing?")
            ws.until(lambda msg: msg["type"] == "segment" and "isn't configured" in msg["segment"]["text"])
        assert client.get("/api/timers").json()["timers"][0]["name"] == "rice"


def test_live_microphone_requires_deepgram_credentials(monkeypatch):
    monkeypatch.delenv("DEEPGRAM_API_KEY", raising=False)
    monkeypatch.delenv("CLOUDFLARE_ACCOUNT_ID", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    providers = build_providers(WebSettings(mode="live"))
    assert providers.info["stt"].name == "deepgram"
    assert not providers.info["stt"].available
    assert new_stt(providers, 1) is None


def test_chef_creates_and_opens_a_recipe_through_cloudflare():
    dish = recipe("Tomato Rice", 2, ["1 cup rice", "1 tomato"], ["Cook the rice with the tomato."])
    bodies = []

    def handle(request):
        body = json.loads(request.content)
        bodies.append(body)
        if not body["stream"]:
            assert "peanuts" in body["messages"][-1]["content"].lower()
            return httpx.Response(200, json={"choices": [{"message": {"content": dish.model_dump_json()}}]})
        return _sse({"choices": [{"delta": {"content": "Here is Tomato Rice."}, "finish_reason": "stop"}]})

    settings = WebSettings(db_path=":memory:")
    providers = build_providers(settings)
    providers.llm = _provider(handle)
    with TestClient(create_app(settings, providers=providers), headers=H) as client:
        signup(client, "chef@example.test")
        client.put("/api/profile", json={"allergies": ["peanuts"]}).raise_for_status()
        created = client.post("/api/cooks", json={"generate": {"dish": "tomato rice", "servings": 2}})
        cook = created.raise_for_status().json()
        assert cook["title"] == dish.title
        with socket(client, cook_id=cook["id"]) as ws:
            ws.say("Why is this dish so comforting?")
            spoken = ws.until(lambda msg: msg["type"] == "segment" and "Tomato Rice" in msg["segment"]["text"])
            assert spoken["segment"]["text"] == "Here is Tomato Rice."
        assert [body["stream"] for body in bodies] == [False, True]
