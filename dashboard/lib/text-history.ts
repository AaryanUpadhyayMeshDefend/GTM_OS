import { useCallback, useRef, useState } from "react";

export type TextHistoryEntry = {
  value: string;
  timestamp: number;
  kind: "type" | "action";
};

export type TextHistoryState = {
  past: string[];
  present: string;
  future: string[];
  lastEditAt: number;
  lastKind: "type" | "action" | "init";
};

const MAX_HISTORY_ENTRIES = 100;
const TYPING_COALESCE_MS = 750;

export function createTextHistory(initial = ""): TextHistoryState {
  return {
    past: [],
    present: initial,
    future: [],
    lastEditAt: 0,
    lastKind: "init",
  };
}

export function pushTextEdit(
  state: TextHistoryState,
  nextValue: string,
  opts?: { action?: boolean; now?: number },
): TextHistoryState {
  if (nextValue === state.present) return state;

  const now = opts?.now ?? Date.now();
  const isAction = Boolean(opts?.action);
  const delta = nextValue.length - state.present.length;
  const crossedNewline =
    Math.abs(delta) <= 4 &&
    ((delta > 0 && nextValue.includes("\n") && nextValue.split("\n").length !== state.present.split("\n").length) ||
      (delta < 0 && state.present.split("\n").length !== nextValue.split("\n").length));
  const largeBurst = Math.abs(delta) > 6;

  const shouldCoalesce =
    !isAction &&
    state.lastKind === "type" &&
    state.past.length > 0 &&
    now - state.lastEditAt <= TYPING_COALESCE_MS &&
    !crossedNewline &&
    !largeBurst;

  if (shouldCoalesce) {
    return {
      past: state.past,
      present: nextValue,
      future: [],
      lastEditAt: now,
      lastKind: "type",
    };
  }

  const nextPast = [...state.past, state.present].slice(-MAX_HISTORY_ENTRIES);
  return {
    past: nextPast,
    present: nextValue,
    future: [],
    lastEditAt: now,
    lastKind: isAction ? "action" : "type",
  };
}

export function undoTextHistory(state: TextHistoryState): TextHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future].slice(0, MAX_HISTORY_ENTRIES),
    lastEditAt: 0,
    lastKind: "init",
  };
}

export function redoTextHistory(state: TextHistoryState): TextHistoryState {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    past: [...state.past, state.present].slice(-MAX_HISTORY_ENTRIES),
    present: next,
    future: rest,
    lastEditAt: 0,
    lastKind: "init",
  };
}

export function useTextHistory(initial = "") {
  const [history, setHistory] = useState<TextHistoryState>(() => createTextHistory(initial));
  const historyRef = useRef(history);
  historyRef.current = history;

  const commitTyping = useCallback((nextValue: string) => {
    const next = pushTextEdit(historyRef.current, nextValue, { action: false });
    historyRef.current = next;
    setHistory(next);
  }, []);

  const commitAction = useCallback((nextValue: string) => {
    const next = pushTextEdit(historyRef.current, nextValue, { action: true });
    historyRef.current = next;
    setHistory(next);
  }, []);

  const undo = useCallback((): string | null => {
    const curr = historyRef.current;
    if (curr.past.length === 0) return null;
    const next = undoTextHistory(curr);
    historyRef.current = next;
    setHistory(next);
    return next.present;
  }, []);

  const redo = useCallback((): string | null => {
    const curr = historyRef.current;
    if (curr.future.length === 0) return null;
    const next = redoTextHistory(curr);
    historyRef.current = next;
    setHistory(next);
    return next.present;
  }, []);

  const reset = useCallback((nextValue: string) => {
    const next = createTextHistory(nextValue);
    historyRef.current = next;
    setHistory(next);
  }, []);

  return {
    text: history.present,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    commitTyping,
    commitAction,
    undo,
    redo,
    reset,
  };
}
