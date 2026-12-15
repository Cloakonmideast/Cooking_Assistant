import { useState } from "react";
import { TabPanel, Tabs, type TabItem } from "../ui";
import { ChangesPanel } from "./ChangesPanel";
import { IngredientsBlock } from "./IngredientsBlock";
import { MethodList } from "./MethodList";
import { useCook } from "./context";
import styles from "./SidePanel.module.css";

export type PanelTab = "now" | "ingredients" | "method" | "changes";

/** Which tabs exist. "now" is only a tab on narrow screens; the ingredient list lives in the main column during preview. */
export function panelTabs(opts: { stage: string; wide: boolean; hasChanges: boolean }): TabItem[] {
  const tabs: TabItem[] = [];
  if (!opts.wide) tabs.push({ id: "now", label: opts.stage === "done" ? "Done" : "Now" });
  if (opts.stage !== "preview") tabs.push({ id: "ingredients", label: "Ingredients" });
  tabs.push({ id: "method", label: "Method" });
  if (opts.hasChanges) tabs.push({ id: "changes", label: "Changes" });
  return tabs;
}

export function PanelBody({ tab }: { tab: PanelTab }) {
  if (tab === "ingredients") return <IngredientsBlock />;
  if (tab === "method") return <MethodList />;
  if (tab === "changes") return <ChangesPanel />;
  return null;
}

/** Wide screens: ingredients, method and changes beside the step. */
export function SidePanel() {
  const { cook } = useCook();
  const hasChanges = cook.changes.length > 0 || cook.modified || cook.saved_recipe !== null;
  const tabs = panelTabs({ stage: cook.stage, wide: true, hasChanges });
  const [chosen, setChosen] = useState<string>("ingredients");
  const value = tabs.some((t) => t.id === chosen) ? chosen : tabs[0].id;

  return (
    <aside className={styles.panel} aria-label="Recipe">
      <Tabs tabs={tabs} value={value} onChange={setChosen} label="Recipe sections" idBase="cook-side" />
      <TabPanel idBase="cook-side" id={value} value={value} className={styles.body}>
        <PanelBody tab={value as PanelTab} />
      </TabPanel>
    </aside>
  );
}
