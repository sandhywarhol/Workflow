import { ReactNode, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { uid, useStore, useT, useWorkspace } from '../../store';
import { getFinalApprovalSummary } from '../finalApproval/finalApprovalEngine';
import { useToast } from '../../ui';
import { AgentMessage, AgentSession, AgentTaskStep, AgentUxPhase } from '../../types';
import { resolveAiSettings } from '../service';
import { clearRagCache } from '../knowledge/rag';
import { runAgentTurn } from './orchestrator';
import { loadCompanyKnowledgeState } from '../companyKnowledge';
import {
  analyzeUserMessageFeedback,
  buildCompletionFeedback,
  type ParsedUserFeedback,
} from './conversationalFeedback';

interface AgentRunnerContextValue {
  activeSessionId: string;
  setActiveSessionId: (id: string) => void;
  draftInput: string;
  setDraftInput: (text: string) => void;
  running: boolean;
  runningSessionId: string | null;
  startedAt: number | null;
  elapsedSec: number;
  liveTasks: AgentTaskStep[];
  uxPhase: AgentUxPhase;
  liveFeedback: ParsedUserFeedback | null;
  speaking: boolean;
  buddyLine: string | undefined;
  clearBuddyLine: () => void;
  ensureSession: (firstUserText?: string) => string;
  createNewSession: () => void;
  deleteSession: (id: string) => void;
  bindProjectToSession: (projectId: string) => void;
  sendInstruction: (overrideText?: string) => Promise<void>;
  stopAgent: () => void;
  pendingFinalApprovalProjectId: string | null;
  openFinalApprovalPrompt: (projectId: string) => void;
  dismissFinalApprovalPrompt: () => void;
}

const AgentRunnerCtx = createContext<AgentRunnerContextValue | null>(null);

export function AgentRunnerProvider({ children }: { children: ReactNode }) {
  const { state, update, updateAndPersist } = useStore();
  const ws = useWorkspace();
  const { tr, lang } = useT();
  const toast = useToast();

  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [draftInput, setDraftInput] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [runningSessionId, setRunningSessionId] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [liveTasks, setLiveTasks] = useState<AgentTaskStep[]>([]);
  const [uxPhase, setUxPhase] = useState<AgentUxPhase>('idle');
  const [liveFeedback, setLiveFeedback] = useState<ParsedUserFeedback | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [buddyLine, setBuddyLine] = useState<string | undefined>(undefined);
  const [pendingFinalApprovalProjectId, setPendingFinalApprovalProjectId] = useState<string | null>(null);

  const speakTimerRef = useRef<number | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const runningRef = useRef(false);
  const submittingRef = useRef(false);
  runningRef.current = running;

  // Always points to the freshest app state even when AssistantPage is unmounted
  const stateRef = useRef(state);
  stateRef.current = state;
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const langRef = useRef(lang);
  langRef.current = lang;

  const sessions = ws.agentSessions.filter((s) => !s.agentId || s.agentId === 'workflow');
  const activeSession = sessions.find((s) => s.id === activeSessionId) || sessions[0];

  // Keep activeSessionId synced when workspace loads or changes while idle
  useEffect(() => {
    if (runningSessionId) {
      setActiveSessionId(runningSessionId);
      return;
    }
    if ((!activeSessionId || !sessions.some((s) => s.id === activeSessionId)) && sessions[0]?.id) {
      setActiveSessionId(sessions[0].id);
    }
  }, [activeSessionId, runningSessionId, sessions]);

  // Persistent elapsed timer driven by startedAt (accurate across tab switches)
  useEffect(() => {
    if (!running || !startedAt) {
      setElapsedSec(0);
      return;
    }
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const iv = window.setInterval(tick, 1000);
    return () => window.clearInterval(iv);
  }, [running, startedAt]);

  const clearBuddyLine = useCallback(() => setBuddyLine(undefined), []);

  const ensureSession = useCallback(
    (firstUserText?: string): string => {
      const curSessions = wsRef.current.agentSessions.filter((s) => !s.agentId || s.agentId === 'workflow');
      const existing = curSessions.find((s) => s.id === activeSessionId) || curSessions[0];
      if (existing) return existing.id;
      const id = uid();
      const now = new Date().toISOString();
      const sess: AgentSession = {
        id,
        agentId: 'workflow',
        title: (firstUserText || tr('New AI Session', 'Sesi AI Baru')).slice(0, 48),
        companyId: wsRef.current.activeCompanyId || undefined,
        createdAt: now,
        updatedAt: now,
        messages: [],
      };
      update((d) => {
        if (!d.agentSessions) d.agentSessions = [];
        d.agentSessions.unshift(sess);
      });
      setActiveSessionId(id);
      return id;
    },
    [activeSessionId, tr, update],
  );

  const createNewSession = useCallback(() => {
    if (runningRef.current) return;
    const id = uid();
    const now = new Date().toISOString();
    const sess: AgentSession = {
      id,
      agentId: 'workflow',
      title: tr('New AI Session', 'Sesi AI Baru'),
      companyId: wsRef.current.activeCompanyId || undefined,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    update((d) => {
      if (!d.agentSessions) d.agentSessions = [];
      d.agentSessions.unshift(sess);
    });
    setActiveSessionId(id);
    setLiveTasks([]);
  }, [tr, update]);

  const deleteSession = useCallback(
    (id: string) => {
      if (runningRef.current) return;
      if (!confirm(tr('Delete this conversation history?', 'Hapus riwayat percakapan ini?'))) return;
      clearRagCache(`wf:${id}`);
      const curSessions = wsRef.current.agentSessions.filter((s) => !s.agentId || s.agentId === 'workflow');
      update((d) => {
        d.agentSessions = (d.agentSessions || []).filter((s) => s.id !== id);
      });
      if (activeSessionId === id) {
        const next = curSessions.find((s) => s.id !== id);
        setActiveSessionId(next?.id || '');
      }
      toast(tr('Conversation deleted', 'Percakapan dihapus'));
    },
    [activeSessionId, toast, tr, update],
  );

  const bindProjectToSession = useCallback(
    (projectId: string) => {
      if (runningRef.current) return;
      const nextProjectId = projectId || undefined;
      const curSessions = wsRef.current.agentSessions.filter((s) => !s.agentId || s.agentId === 'workflow');
      const cur = curSessions.find((s) => s.id === activeSessionId) || curSessions[0];

      // Strict context isolation: never mix an existing conversation's history into a different project
      if (cur && cur.messages.length > 0 && cur.projectId !== nextProjectId) {
        const id = uid();
        const now = new Date().toISOString();
        const targetProj = nextProjectId ? wsRef.current.projects.find((p) => p.id === nextProjectId) : undefined;
        const sess: AgentSession = {
          id,
          agentId: 'workflow',
          projectId: nextProjectId,
          title: targetProj ? targetProj.name.slice(0, 48) : tr('New AI Session', 'Sesi AI Baru'),
          companyId: wsRef.current.activeCompanyId || undefined,
          createdAt: now,
          updatedAt: now,
          messages: [],
        };
        update((d) => {
          if (!d.agentSessions) d.agentSessions = [];
          d.agentSessions.unshift(sess);
        });
        setActiveSessionId(id);
        setLiveTasks([]);
        toast(
          tr(
            'Started a fresh isolated session for the selected project context',
            'Memulai sesi terisolasi baru untuk konteks proyek yang dipilih',
          ),
        );
        return;
      }

      const sid = ensureSession();
      update((d) => {
        const s = (d.agentSessions || []).find((x) => x.id === sid);
        if (s) {
          s.projectId = nextProjectId;
          s.updatedAt = new Date().toISOString();
        }
      });
    },
    [activeSessionId, ensureSession, toast, tr, update],
  );

  const sendInstruction = useCallback(
    async (overrideText?: string) => {
      const text = (overrideText ?? draftInput).trim();
      // Immediate synchronous lock prevents fast double-Enter or button+Enter duplicate submissions
      if (!text || runningRef.current || submittingRef.current) return;
      submittingRef.current = true;
      runningRef.current = true;
      setDraftInput('');

      const curSessions = wsRef.current.agentSessions.filter((s) => !s.agentId || s.agentId === 'workflow');
      const existingSess = curSessions.find((s) => s.id === activeSessionId) || curSessions[0];
      const wantsFreshProject =
        /\b(project\s+creation|buat(?:kan)?(?:\s+saya)?\s+(?:proyek|project)\s+baru|create\s+(?:a\s+)?(?:new\s+)?project|new\s+project)\b/i.test(
          text,
        );

      // Strict Context Isolation: if the user explicitly creates a NEW project while currently inside
      // a session bound to an older project, automatically start a brand-new clean session so zero
      // old conversation history or previous project fields can ever leak in.
      let sid: string;
      let prevHistory: AgentMessage[];
      let currentProjId: string | undefined;
      if (wantsFreshProject && existingSess && (existingSess.projectId || existingSess.messages.length > 0)) {
        sid = uid();
        const now = new Date().toISOString();
        const freshSess: AgentSession = {
          id: sid,
          agentId: 'workflow',
          title: text.slice(0, 52),
          companyId: wsRef.current.activeCompanyId || undefined,
          createdAt: now,
          updatedAt: now,
          messages: [],
        };
        update((d) => {
          if (!d.agentSessions) d.agentSessions = [];
          d.agentSessions.unshift(freshSess);
        });
        setActiveSessionId(sid);
        prevHistory = [];
        currentProjId = undefined;
      } else {
        sid = ensureSession(text);
        const targetSession = curSessions.find((s) => s.id === sid);
        prevHistory = targetSession?.messages || [];
        currentProjId = targetSession?.projectId;
      }

      const userMsg: AgentMessage = {
        id: uid(),
        role: 'user',
        content: text,
        ts: new Date().toISOString(),
      };

      update((d) => {
        const s = (d.agentSessions || []).find((x) => x.id === sid);
        if (!s) return;
        if (s.messages.length === 0) s.title = text.slice(0, 52);
        s.messages.push(userMsg);
        s.updatedAt = userMsg.ts;
      });

      setRunning(true);
      setRunningSessionId(sid);
      setStartedAt(Date.now());
      setLiveTasks([]);
      // STATE 1: MESSAGE RECEIVED
      setUxPhase('message_received');
      setLiveFeedback(null);

      // Deterministic lightweight interpretation (zero extra Gemini API calls)
      const parsedFeedback = analyzeUserMessageFeedback(text, langRef.current, Boolean(currentProjId));

      try {
        // STATE 2 & 3: UNDERSTANDING & ACTION PREVIEW (reflects actual parsed input)
        setLiveFeedback(parsedFeedback);
        if (parsedFeedback.isAmbiguous) {
          setUxPhase('needs_clarification');
        } else if (parsedFeedback.actionPreview.length > 0) {
          setUxPhase('action_preview');
        } else if (parsedFeedback.hasMaterialUnderstanding) {
          setUxPhase('understood');
        } else {
          setUxPhase('interpreting');
        }

        const snap = stateRef.current;
        const wsSnap = wsRef.current;
        const commitAtomic = async (recipe: (d: typeof snap) => void) => {
          const res = await updateAndPersist(recipe);
          stateRef.current = res.state;
          return res;
        };
        const companyKnowledge = await loadCompanyKnowledgeState();
        const result = await runAgentTurn({
          sessionId: sid,
          instruction: text,
          history: [...prevHistory, userMsg],
          activeProjectId: currentProjId,
          activeCompanyId: wsSnap.activeCompanyId || undefined,
          projects: snap.projects,
          storyboards: snap.storyboards || [],
          knowledgeDocs: snap.knowledgeDocs || [],
          knowledgeChunks: snap.knowledgeChunks || [],
          companyKnowledge,
          savedPicCount: wsSnap.pics.length,
          aiSettings: resolveAiSettings(snap.settings.ai),
          scheduleConfig: snap.settings.schedule,
          appLang: langRef.current,
          update,
          commitAtomic,
          getLatestProjects: () => stateRef.current.projects,
          onTasksChange: (t) => {
            setLiveTasks(t);
            // STATE 4: WORKING / EXECUTION once real tasks begin running
            if (t.some((step) => step.status === 'running' || step.status === 'done')) {
              setUxPhase('executing');
            }
          },
          onRegisterCancel: (fn) => {
            cancelRef.current = fn;
          },
        });

        const projectMutated = Boolean(
          result.ok &&
            !result.persistenceError &&
            (Boolean(result.projectId && result.projectId !== currentProjId) ||
              (result.assistantMessage.completedSections?.length || 0) > 0),
        );

        // STATE 5: COMPLETED / NEEDS_CLARIFICATION / ERROR (persisted only after Workflow Core confirms)
        const tentativeUx = buildCompletionFeedback({
          parsed: parsedFeedback,
          assistantMessage: result.assistantMessage,
          ok: result.ok,
          persistedOk: true,
          persistenceError: result.persistenceError,
          projectMutated,
          lang: langRef.current,
        });
        const finalAssistantMsg: AgentMessage = {
          ...result.assistantMessage,
          uxFeedback: tentativeUx,
        };

        const msgPersist = await updateAndPersist((d) => {
          const s = (d.agentSessions || []).find((x) => x.id === sid);
          if (!s) return;
          if (result.projectId) s.projectId = result.projectId;
          s.messages.push(finalAssistantMsg);
          s.updatedAt = finalAssistantMsg.ts;
        });
        stateRef.current = msgPersist.state;
        if (!msgPersist.ok || result.persistenceError) {
          const errUx = buildCompletionFeedback({
            parsed: parsedFeedback,
            assistantMessage: result.assistantMessage,
            ok: false,
            persistedOk: false,
            persistenceError: result.persistenceError || msgPersist.error,
            projectMutated: false,
            lang: langRef.current,
          });
          update((d) => {
            const s = (d.agentSessions || []).find((x) => x.id === sid);
            const last = s?.messages[s.messages.length - 1];
            if (last && last.id === finalAssistantMsg.id) last.uxFeedback = errUx;
          });
          toast(
            tr(
              `Database save error: ${result.persistenceError || msgPersist.error}`,
              `Gagal menyimpan ke database: ${result.persistenceError || msgPersist.error}`,
            ),
            'terra',
          );
        }

        // Trigger centralized Final Approval Review once after Workflow Agent completes a project mutation
        // (never per section, and never show an empty popup when 0 items need action)
        const mutatedProjectId = result.projectId || currentProjId;
        if (projectMutated && msgPersist.ok && mutatedProjectId) {
          const latestProj = (msgPersist.state.projects || []).find((x) => x.id === mutatedProjectId);
          if (latestProj) {
            const faSummary = getFinalApprovalSummary(latestProj);
            if (!faSummary.isFinal && faSummary.pendingCount > 0) {
              setPendingFinalApprovalProjectId(latestProj.id);
            }
          }
        }

        // Notify user if they navigated to another tab while the agent finished
        const onAssistantRoute = window.location.hash.startsWith('#/assistant');
        if (!onAssistantRoute) {
          toast(
            result.ok
              ? tr('Workflow Agent finished your request', 'Workflow Agent selesai memproses perintah Anda')
              : tr('Workflow Agent stopped with a notice', 'Workflow Agent berhenti dengan catatan'),
            result.ok ? 'sage' : 'terra',
          );
        }

        const firstLine = (result.assistantMessage.content || '')
          .replace(/\*\*/g, '')
          .split('\n')[0]
          .slice(0, 140);
        if (firstLine) {
          setBuddyLine(firstLine);
          setSpeaking(true);
          if (speakTimerRef.current) window.clearTimeout(speakTimerRef.current);
          speakTimerRef.current = window.setTimeout(() => setSpeaking(false), 4200);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || 'Unknown error');
        const errMessage: AgentMessage = {
          id: uid(),
          role: 'assistant',
          ts: new Date().toISOString(),
          content:
            langRef.current === 'id'
              ? `Terjadi kendala saat menjalankan Workflow Agent: ${msg}. Silakan coba lagi.`
              : `Workflow Agent encountered an unexpected error: ${msg}. Please try again.`,
          uxFeedback: {
            phase: 'error',
            errorRecovery:
              langRef.current === 'id'
                ? `Kendala sementara (${msg}). Pesan Anda tetap tersimpan dan aman untuk dicoba kembali.`
                : `Temporary issue (${msg}). Your message is preserved and safe to retry.`,
            persistedDataChanged: false,
          },
        };
        update((d) => {
          const s = (d.agentSessions || []).find((x) => x.id === sid);
          if (!s) return;
          s.messages.push(errMessage);
          s.updatedAt = errMessage.ts;
        });
        toast(tr('Workflow Agent encountered an error', 'Workflow Agent mengalami kendala'), 'terra');
      } finally {
        cancelRef.current = null;
        submittingRef.current = false;
        runningRef.current = false;
        setRunning(false);
        setRunningSessionId(null);
        setStartedAt(null);
        setLiveTasks([]);
        setUxPhase('idle');
        setLiveFeedback(null);
      }
    },
    [draftInput, ensureSession, toast, tr, update, updateAndPersist],
  );

  const stopAgent = useCallback(() => {
    cancelRef.current?.();
    toast(tr('Stopping Workflow Agent…', 'Menghentikan Workflow Agent…'));
  }, [toast, tr]);

  const openFinalApprovalPrompt = useCallback((projectId: string) => {
    setPendingFinalApprovalProjectId(projectId);
  }, []);

  const dismissFinalApprovalPrompt = useCallback(() => {
    setPendingFinalApprovalProjectId(null);
  }, []);

  return (
    <AgentRunnerCtx.Provider
      value={{
        activeSessionId: activeSession?.id || activeSessionId,
        setActiveSessionId,
        draftInput,
        setDraftInput,
        running,
        runningSessionId,
        startedAt,
        elapsedSec,
        liveTasks,
        uxPhase,
        liveFeedback,
        speaking,
        buddyLine,
        clearBuddyLine,
        ensureSession,
        createNewSession,
        deleteSession,
        bindProjectToSession,
        sendInstruction,
        stopAgent,
        pendingFinalApprovalProjectId,
        openFinalApprovalPrompt,
        dismissFinalApprovalPrompt,
      }}
    >
      {children}
    </AgentRunnerCtx.Provider>
  );
}

export function useAgentRunner() {
  const ctx = useContext(AgentRunnerCtx);
  if (!ctx) throw new Error('useAgentRunner must be used inside AgentRunnerProvider');
  return ctx;
}
