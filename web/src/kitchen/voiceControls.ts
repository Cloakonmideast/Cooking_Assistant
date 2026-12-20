type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

export interface VoiceControl {
  element: HTMLElement;
  label: string;
}

const selector = 'a[href], button, input, select, textarea, [role="tab"], [role="switch"], summary';

export function spokenKey(text: string): string {
  return text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

function labelFor(element: HTMLElement): string {
  const ariaLabel = element.getAttribute("aria-label");
  if (ariaLabel) return ariaLabel;
  const references = element.getAttribute("aria-labelledby");
  if (references) {
    return references.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
  }
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) {
    return Array.from(element.labels ?? [], (label) => {
      const copy = label.cloneNode(true) as HTMLLabelElement;
      copy.querySelectorAll("input, select, textarea, .sr-only").forEach((node) => node.remove());
      return copy.textContent?.trim() ?? "";
    }).join(" ") || element.getAttribute("placeholder") || "";
  }
  return element.innerText.trim().replace(/\s+/g, " ");
}

export function pageControls(): VoiceControl[] {
  const scope = document.querySelector("dialog[open]") ?? document.querySelector("main") ?? document.body;
  return Array.from(scope.querySelectorAll<HTMLElement>(selector)).flatMap((element) => {
    if (!element.getClientRects().length || element.matches(":disabled, [type=password], [type=file], [type=hidden]") ||
        element.closest('[inert], [aria-hidden="true"]') || element.getAttribute("aria-disabled") === "true" ||
        getComputedStyle(element).visibility === "hidden") return [];
    const label = labelFor(element);
    return label ? [{ element, label }] : [];
  });
}

export function isEditable(element: Element | null): element is Field {
  return (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement)
    && !element.matches(":disabled, [readonly], [type=password], [type=file], [type=hidden], [type=checkbox], [type=radio], [type=button], [type=submit]");
}

export function chooseControls(controls: VoiceControl[], text: string): VoiceControl[] {
  const name = spokenKey(text);
  if (!name) return [];
  const exact = controls.filter((control) => spokenKey(control.label) === name);
  if (exact.length) return exact;
  return controls.filter((control) => ` ${spokenKey(control.label)} `.includes(` ${name} `));
}

export function enterText(field: Field, text: string): boolean {
  let value = text;
  if (field instanceof HTMLSelectElement) {
    const option = Array.from(field.options).find((candidate) => !candidate.disabled &&
      [candidate.value, candidate.label].some((part) => spokenKey(part) === spokenKey(text)));
    if (!option) return false;
    value = option.value;
  }
  const prototype = field instanceof HTMLSelectElement ? HTMLSelectElement.prototype :
    field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  return field.value === value;
}

/** Commit controls such as profile tags that accept an input value with Enter. */
export function pressEnter(element: HTMLElement): void {
  const handled = !element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  if (!handled && isEditable(element) && !(element instanceof HTMLTextAreaElement)) element.form?.requestSubmit();
}
