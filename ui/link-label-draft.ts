import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  isReplaying,
  registerPendingEditFlusher,
  updateLink,
  viewProject,
} from "./state.ts";
import type { Link } from "./types.ts";

/** 確定の Enter か。変換を確定する Enter では確定しない（PLAN.md §14 改訂32）。 */
export function isCommitEnter(
  event: KeyboardEvent,
  composing: boolean,
): boolean {
  return (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !composing
  );
}

type InputEvent<E extends Event> = E & { currentTarget: HTMLInputElement };

/**
 * 糸ラベルの書きかけ。右パネルとボードの欄は、同じ決まりで保存する。
 * blur・Enter で変わったときだけ保存し、書いている間は相手の値で上書きしない（T098）。
 * `onCancel` を渡すと、Esc で書いた分を捨てる。
 */
export function useLinkLabelDraft(
  link: Link | null,
  replaying: boolean,
  onCancel?: () => void,
) {
  const [label, setLabel] = useState("");
  const labelRef = useRef("");
  const dirtyRef = useRef(false);
  const startRef = useRef("");
  const composingRef = useRef(false);
  const prevIdRef = useRef<string | undefined>();
  const linkId = link?.id;

  const save = useCallback(async (id: string) => {
    if (isReplaying.value || !dirtyRef.current) return;
    dirtyRef.current = false;
    const current = viewProject.value?.links.find((item) => item.id === id);
    if (!current) return;
    const value = labelRef.current;
    const changed = value !== startRef.current;
    labelRef.current = changed ? value : (current.label ?? "");
    setLabel(labelRef.current);
    if (changed && value !== (current.label ?? ""))
      await updateLink(id, { label: value });
  }, []);

  useEffect(() => {
    const idChanged = linkId !== prevIdRef.current;
    prevIdRef.current = linkId;
    if (replaying || idChanged || !dirtyRef.current) {
      labelRef.current = link?.label ?? "";
      dirtyRef.current = false;
      setLabel(link?.label ?? "");
    }
  }, [linkId, link?.label, replaying]);

  useEffect(() => {
    if (!linkId) return;
    const unregister = registerPendingEditFlusher(() => save(linkId));
    return () => {
      unregister();
      void save(linkId);
    };
  }, [linkId, save]);

  const inputProps = {
    value: label,
    disabled: replaying,
    onCompositionStart: () => {
      composingRef.current = true;
    },
    onCompositionEnd: (event: InputEvent<CompositionEvent>) => {
      composingRef.current = false;
      if (linkId && document.activeElement !== event.currentTarget)
        void save(linkId);
    },
    onKeyDown: (event: InputEvent<KeyboardEvent>) => {
      if (isCommitEnter(event, composingRef.current)) {
        event.preventDefault();
        event.currentTarget.blur();
      } else if (
        onCancel &&
        event.key === "Escape" &&
        !event.isComposing &&
        !composingRef.current
      ) {
        event.preventDefault();
        dirtyRef.current = false;
        onCancel();
      }
    },
    onInput: (event: InputEvent<Event>) => {
      if (!dirtyRef.current) startRef.current = labelRef.current;
      labelRef.current = event.currentTarget.value;
      dirtyRef.current = true;
      setLabel(event.currentTarget.value);
    },
    onBlur: () => {
      if (!composingRef.current && linkId) void save(linkId);
    },
  };
  return inputProps;
}
