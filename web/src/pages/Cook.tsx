import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { X } from "lucide-react";
import { ApiError, getCook, openCook } from "../api/client";
import type { CookState } from "../api/types";
import { MiniTimers } from "../components/TimerCup";
import { Banner, Button, EmptyState, IconButton, Skeleton, SkeletonLines, TabPanel, Tabs } from "../components/ui";
import { shallowEqual, useKitchen, useKitchenFocus } from "../kitchen";
import { usePageTitle } from "../layout/ShellMeta";
import { DiscardDialog, SaveDialog } from "../components/cook/ChangesPanel";
import { CookContext, type CookModal } from "../components/cook/context";
import { pickCook } from "../components/cook/cookModel";
import { AddIngredientDialog, IngredientDialog } from "../components/cook/IngredientDialogs";
import { StepDialog } from "../components/cook/MethodList";
import { PanelBody, SidePanel, panelTabs, type PanelTab } from "../components/cook/SidePanel";
import { CookingStage, DoneStage, PrepStage, PreviewStage, StageBar } from "../components/cook/Stages";
import { FiredAlerts, TimerDialog, TimersSection } from "../components/cook/Timers";
import { useTimerHandlers } from "../components/cook/timerHandlers";
import { TopBar } from "../components/cook/TopBar";
import { useCookActions } from "../components/cook/useCookActions";
import { useMediaQuery } from "../components/cook/useMediaQuery";
import { VoiceBar } from "../components/cook/VoiceBar";
import styles from "./Cook.module.css";

function Warnings({ cook }: { cook: CookState }) {
  if (cook.warnings.length === 0) return null;
  return (
    <Banner tone="danger" title={cook.warnings.length === 1 ? "Check this against your profile" : "Check these against your profile"}>
      <ul className={styles.warnList}>
        {cook.warnings.map((w, i) => (
          <li key={i}>{w}</li>
        ))}
      </ul>
    </Banner>
  );
}

function CookSkeleton() {
  return (
    <div className={styles.page}>
      <div className={styles.skelTop}>
        <Skeleton width={48} height={48} radius={10} />
        <Skeleton width={220} height={22} />
      </div>
      <div className={styles.body} role="status" aria-label="Opening your cook">
        <Skeleton width={160} height={36} radius={999} />
        <Skeleton width="80%" height={44} />
        <Skeleton width="60%" height={44} />
        <SkeletonLines lines={4} />
      </div>
    </div>
  );
}

export default function Cook() {
  const params = useParams();
  const id = Number(params.cookId);
  const validId = Number.isInteger(id) && id > 0;

  useKitchenFocus("cook", { cookId: validId ? id : undefined });
  const storeCook = useKitchen((s) => s.cook);
  const { ready, offset, timers } = useKitchen(
    (s) => ({ ready: s.ready, offset: s.serverOffsetMs, timers: s.timers }),
    shallowEqual,
  );
  const wide = useMediaQuery("(min-width: 768px)");

  const [restCook, setRestCook] = useState<CookState | null>(null);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [modal, setModal] = useState<CookModal>(null);
  const [tab, setTab] = useState<string>("now");

  const cook = useMemo(
    () => pickCook(storeCook && storeCook.id === id ? storeCook : null, restCook && restCook.id === id ? restCook : null),
    [storeCook, restCook, id],
  );

  const { run, error, clearError, reportError } = useCookActions(cook);
  const handlers = useTimerHandlers(reportError);
  usePageTitle(cook?.title);

  // Load our own copy right away, so the page works before the socket has answered.
  useEffect(() => {
    if (!validId) return;
    setRestCook(null);
    setLoadError(null);
    const ctrl = { cancelled: false };
    getCook(id).then(
      (c) => {
        if (!ctrl.cancelled) setRestCook(c);
      },
      (err) => {
        if (!ctrl.cancelled) setLoadError(err instanceof ApiError ? err : new ApiError(0, "Couldn't open this cook. Try again."));
      },
    );
    return () => {
      ctrl.cancelled = true;
    };
  }, [id, validId]);

  // Once the kitchen is ready, make this the active cook if the kitchen holds another one (or none).
  const openedFor = useRef<number | null>(null);
  const resumable = cook?.status === "active" && cook.stage !== "done";
  useEffect(() => {
    if (!validId || !ready || !resumable) return;
    if (storeCook && storeCook.id === id) return;
    if (openedFor.current === id) return;
    openedFor.current = id;
    openCook(id).then(setRestCook, (err) => {
      openedFor.current = null;
      reportError(err instanceof ApiError ? err.detail : "Couldn't make this the active cook. Try again.");
    });
  }, [validId, ready, resumable, storeCook, id, reportError]);

  const adoptCook = useCallback((c: CookState) => setRestCook(c), []);
  const openModal = useCallback((m: CookModal) => setModal(m), []);
  const closeModal = useCallback(() => setModal(null), []);

  const value = useMemo(() => (cook ? { cook, run, wide, openModal, adoptCook } : null), [cook, run, wide, openModal, adoptCook]);

  if (!validId || (loadError && !cook)) {
    const missing = !validId || loadError?.status === 404;
    return (
      <div className={styles.page}>
        <div className={styles.body}>
          <EmptyState
            title={missing ? "That cook isn't here" : "Couldn't open this cook"}
            description={missing ? "It may have been removed. Start something new from home, or open it from your recipes." : loadError?.detail}
            action={
              <>
                <Link to="/">
                  <Button variant="primary">Back to home</Button>
                </Link>
              </>
            }
          />
        </div>
      </div>
    );
  }
  if (!cook || !value) return <CookSkeleton />;

  const hasChanges = cook.changes.length > 0 || cook.modified || cook.saved_recipe !== null;
  const tabs = panelTabs({ stage: cook.stage, wide, hasChanges });
  const activeTab = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id ?? "now";

  const main = (
    <div className={styles.main}>
      {cook.stage === "preview" && <PreviewStage />}
      {cook.stage === "prep" && <PrepStage />}
      {cook.stage === "cooking" && <CookingStage />}
      {cook.stage === "done" && <DoneStage />}
      {cook.stage !== "done" && <TimersSection handlers={handlers} always={cook.stage === "cooking"} />}
    </div>
  );

  return (
    <CookContext.Provider value={value}>
      <div className={styles.page}>
        <TopBar />
        <FiredAlerts handlers={handlers} />

        <div className={styles.body}>
          <Warnings cook={cook} />
          <MiniTimers timers={timers.filter((timer) => timer.state === "running" || timer.state === "paused")}
            serverOffsetMs={offset} layout="inline" max={wide ? 4 : 2} className={styles.mini} showNames linkToCook={false} />

          {wide ? (
            <div className={cook.stage === "done" ? styles.single : styles.layout}>
              {main}
              {cook.stage === "done" ? null : <SidePanel />}
            </div>
          ) : (
            <>
              <Tabs tabs={tabs} value={activeTab} onChange={setTab} label="Recipe sections" idBase="cook-tabs" className={styles.tabs} />
              <TabPanel idBase="cook-tabs" id={activeTab} value={activeTab} className={styles.tabPanel}>
                {activeTab === "now" ? main : <PanelBody tab={activeTab as PanelTab} />}
              </TabPanel>
            </>
          )}
        </div>

        <div className={styles.dock}>
          {error && (
            <div className={styles.error} role="alert">
              <p>{error}</p>
              <IconButton label="Dismiss message" icon={<X size={20} strokeWidth={1.75} />} onClick={clearError} />
            </div>
          )}
          <StageBar />
          <VoiceBar example="Type, like ‘next’" listeningHint="Say next, repeat, or ask about the dish."
            onResumeReading={() => void run("resume_reading")} />
        </div>

        <IngredientDialog index={modal?.kind === "ingredient" ? modal.index : null} onClose={closeModal} />
        <AddIngredientDialog open={modal?.kind === "add-ingredient"} onClose={closeModal} />
        <StepDialog number={modal?.kind === "step" ? modal.number : null} onClose={closeModal} />
        <TimerDialog open={modal?.kind === "timer"} onClose={closeModal} />
        <SaveDialog open={modal?.kind === "save"} onClose={closeModal} />
        <DiscardDialog open={modal?.kind === "discard"} onClose={closeModal} />
      </div>
    </CookContext.Provider>
  );
}
