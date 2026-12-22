import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { listRecipes, getActiveCook, addShoppingItem } from "../api/client";
import { useAuth } from "../auth";
import { getKitchen, useVoice } from "../kitchen";
import { chooseControls, enterText, isEditable, pageControls, pressEnter, spokenKey, type VoiceControl } from "../kitchen/voiceControls";
import { Button } from "./ui";
import styles from "./ChefVoice.module.css";

const destinations: Record<string, string> = {
  home: "/", kitchen: "/", recipes: "/recipes", "recipe book": "/recipes", "my recipes": "/recipes",
  pantry: "/pantry", shopping: "/shopping", "shopping list": "/shopping", "ask your recipes": "/ask",
  ask: "/ask", profile: "/profile", "my profile": "/profile", community: "/community",
  "community recipes": "/community", "import a recipe": "/recipes/import", "import recipe": "/recipes/import",
  import: "/recipes/import", "new recipe": "/recipes/new", "recipe builder": "/recipes/new",
  "comment reports": "/community/moderation",
};
const numbers: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

export function ChefVoice() {
  const { user } = useAuth();
  return user ? <SignedInChef key={user.id} onboarded={user.onboarded} /> : null;
}

function SignedInChef({ onboarded }: { onboarded: boolean }) {
  const { signOut } = useAuth();
  const voice = useVoice();
  const navigate = useNavigate();
  const location = useLocation();
  const [notice, setNotice] = useState("");
  const [readyNotice, setReadyNotice] = useState("");
  const [choices, setChoices] = useState<VoiceControl[]>([]);
  const choiceRef = useRef<VoiceControl[]>([]);
  const deadline = useRef<number | undefined>(undefined);
  const readyDeadline = useRef<number | undefined>(undefined);
  const handler = useRef<(text: string, command?: string) => void>(() => {});
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const inlineMic = location.pathname === "/" || /^\/(cook|drafts)\/[^/]+$/.test(location.pathname) || !onboarded;

  function speak(text: string) {
    setNotice(text);
    window.clearTimeout(deadline.current);
    deadline.current = window.setTimeout(() => { setNotice(""); setChoices([]); choiceRef.current = []; }, 30_000);
    if (!getKitchen().getState().muted && window.speechSynthesis && typeof SpeechSynthesisUtterance !== "undefined") {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(text));
    }
  }

  function show(controls: VoiceControl[]) {
    const visible = controls.slice(0, 10);
    if (!visible.length) { speak("I couldn't find an available control on this screen."); return; }
    choiceRef.current = visible;
    setChoices(visible);
    speak(visible.map((control, i) => `${i + 1}, ${control.label}`).join(". ") + ". Say choose and a number.");
  }

  function act(control: VoiceControl) {
    if (!control.element.isConnected || control.element.matches(":disabled")) return;
    choiceRef.current = [];
    setChoices([]);
    control.element.focus();
    if (isEditable(control.element)) speak(`Focused ${control.label}. Say type, followed by your text.`);
    else control.element.click();
  }

  async function handle(raw: string, command?: string) {
    const text = spokenKey(command ?? raw).replace(/^(?:(?:please|can you|could you|would you) )+/, "").replace(/ please$/, "");
    if (!text) { getKitchen().actions.say(raw); return; }
    if (text === "turn microphone off" || text === "stop listening") { voice.stopListening(); return; }
    if (text === "stop speaking") { window.speechSynthesis?.cancel(); voice.interrupt(); return; }
    if (text === "mute assistant" || text === "mute chef") { voice.setMuted(true); return; }
    if (text === "unmute assistant" || text === "unmute chef") { voice.setMuted(false); return; }
    if (text === "what s your name" || text === "who are you") { speak("I'm Chef, your cooking assistant."); return; }
    if (text === "sign out" || text === "log out") { await signOut(); navigate("/signin"); return; }
    if (/^(?:help|what can i say|show controls|list controls)$/.test(text)) { show(pageControls()); return; }
    if (text === "read this page" || text === "read the screen") {
      const pane = document.querySelector<HTMLElement>("dialog[open]") ?? document.querySelector<HTMLElement>("main");
      if (pane) speak(pane.innerText.trim().slice(0, 600));
      return;
    }
    const selection = /^(?:choose|number|click number) (\w+)$/.exec(text);
    if (selection && choiceRef.current.length) {
      const chosen = choiceRef.current[(numbers[selection[1]] ?? Number(selection[1])) - 1];
      if (chosen) act(chosen);
      else speak("Choose one of the listed numbers.");
      return;
    }
    if (text === "go back a page" || text === "previous page in app") { navigate(-1); return; }
    if (text === "scroll down" || text === "scroll up") {
      const pane = document.querySelector<HTMLElement>("dialog[open]");
      const top = window.innerHeight * (text.endsWith("down") ? 0.7 : -0.7);
      (pane ?? window).scrollBy({ top });
      return;
    }

    const routeName = text.replace(/^(?:go to|open|show|take me to|start a) (?:the )?/, "");
    if (onboarded && Object.prototype.hasOwnProperty.call(destinations, routeName)) {
      navigate(destinations[routeName]);
      return;
    }
    if (onboarded && /^(?:resume|carry on|continue) cooking$/.test(text)) {
      const { cook } = await getActiveCook();
      if (cook) navigate(`/cook/${cook.id}`);
      else speak("There is no active recipe. Ask me to find a recipe, or open your recipe book.");
      return;
    }
    const savedRecipe = /^(?:open|show) (?:my )?(?:saved )?recipe (?:for )?(.+)$/i.exec(raw);
    if (onboarded && savedRecipe) {
      const { recipes } = await listRecipes({ q: savedRecipe[1] });
      const exact = recipes.find((recipe) => spokenKey(recipe.title) === spokenKey(savedRecipe[1]));
      if (exact || recipes.length === 1) navigate(`/recipes/${(exact ?? recipes[0]).id}`);
      else { navigate("/recipes"); speak(recipes.length ? "Several saved recipes match. Choose one from Recipes." : "I couldn't find that saved recipe."); }
      return;
    }
    const shopping = /^add (.+?) to (?:my |the )?shopping list[.!?]*$/i.exec(raw);
    if (onboarded && shopping) {
      await addShoppingItem(shopping[1]);
      if (location.pathname === "/shopping") navigate("/shopping", { replace: true, state: { chefUpdate: Date.now() } });
      speak(`Added ${shopping[1]} to your shopping list.`);
      return;
    }
    if (text === "press enter" || text === "submit form") {
      if (document.activeElement instanceof HTMLElement) pressEnter(document.activeElement);
      return;
    }
    const fieldWords = /^(?:set|fill|enter in) (.+?) (?:to|with) (.+)$/i.exec(raw);
    const dictation = /^(type|dictate|append) (.+)$/i.exec(raw);
    if (fieldWords || dictation || text === "clear field") {
      const fields = fieldWords ? chooseControls(pageControls().filter(({ element }) => isEditable(element)), fieldWords[1]) : [];
      const field = fieldWords ? fields[0]?.element : document.activeElement;
      if (fields.length > 1) { show(fields); return; }
      if (isEditable(field)) {
        const value = fieldWords?.[2] ?? dictation?.[2] ?? "";
        const next = dictation?.[1].toLowerCase() === "append" && field.value ? `${field.value} ${value}` : value;
        field.focus();
        if (!enterText(field, next)) speak("That value isn't available for this field.");
        return;
      }
      if (!fieldWords) { speak("Say focus followed by a field name first."); return; }
    }
    const control = /^(?:click|tap|press|select|focus|check|uncheck) (?:the )?(.+)$/.exec(text);
    if (control && !/^check (?:my |the )?(?:saved |usual )?pantry(?: staples| ingredients)?$/.test(text)) {
      const matches = chooseControls(pageControls(), control[1]);
      if (matches.length === 1) {
        const element = matches[0].element;
        if (/^(?:check|uncheck) /.test(text)) {
          const current = element instanceof HTMLInputElement && element.type === "checkbox" ? element.checked :
            element.hasAttribute("aria-checked") ? element.getAttribute("aria-checked") === "true" : null;
          if (current === text.startsWith("check ")) return;
        }
        act(matches[0]);
      }
      else show(matches);
      return;
    }
    getKitchen().actions.say(raw);
  }

  handler.current = (text, command) => {
    window.clearTimeout(readyDeadline.current);
    setReadyNotice("");
    window.speechSynthesis?.cancel();
    if (getKitchen().getState().playing) voice.interrupt();
    setNotice("");
    void handle(text, command).catch(() => speak("Chef couldn't complete that action. Please try again."));
  };

  useEffect(() => {
    const socket = getKitchen().socket;
    const command = socket.onMessage("chef_command", ({ text, command }) => handler.current(text, command));
    const ready = socket.onMessage("chef_ready", ({ follow_up, seconds }) => {
      window.clearTimeout(readyDeadline.current);
      setReadyNotice(follow_up ? "Chef is listening for your answer." : "Chef is ready. Say a command.");
      readyDeadline.current = window.setTimeout(() => setReadyNotice(""), seconds * 1000);
    });
    const opened = socket.onMessage("open_cook", ({ cook_id }) => navigateRef.current(`/cook/${cook_id}`));
    return () => {
      command(); ready(); opened();
      window.clearTimeout(deadline.current);
      window.clearTimeout(readyDeadline.current);
      window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => { choiceRef.current = []; setChoices([]); setNotice(""); }, [location.pathname]);
  useEffect(() => {
    if (voice.mic === "off") {
      window.clearTimeout(readyDeadline.current);
      setReadyNotice("");
    }
  }, [voice.mic]);

  if (inlineMic && !notice && !(voice.listening && readyNotice)) return null;
  return <aside className={`${styles.dock} ${inlineMic ? styles.compact : ""}`} aria-label="Chef voice controls">
    {notice && <div className={styles.status} role="status">
      {choices.length ? <ol>{choices.map((choice, i) => <li key={i}>{choice.label}</li>)}</ol> : notice}
    </div>}
    {voice.listening && readyNotice && <div className={styles.status} role="status">{readyNotice}</div>}
    {!inlineMic && <>
      {voice.error && <p className={styles.status} role="alert">{voice.error}</p>}
      <Button aria-pressed={voice.listening} disabled={voice.mic === "starting"}
        icon={voice.listening ? <Mic size={20} /> : <MicOff size={20} />} onClick={() => void voice.toggleListening()}>
        {voice.listening ? "Chef mic on · Say Hey Chef" : "Turn Chef microphone on"}
      </Button>
    </>}
  </aside>;
}
