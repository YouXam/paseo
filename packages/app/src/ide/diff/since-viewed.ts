import { useCallback, useEffect, useState } from "react";
import { loadViewedSnapshot } from "@/git/viewed-snapshots";

export interface SinceViewed {
  /** The snapshot exists, so the toggle can show the changes since the file was viewed. */
  available: boolean;
  /** The old side shows the file as it was when viewed. */
  active: boolean;
  toggle(): void;
  /** The old side's text while active. */
  text: string | null;
}

/**
 * "Changes since viewed": a file that changed after it was marked viewed can show only what
 * changed since, against the file as it was when viewed, instead of its whole change.
 * `key` comes from the review, which needs the editor's models, so the state is created before
 * the models (`useSinceViewedState`) and fed its key after the review (`useSinceViewedKey`).
 */
export function useSinceViewedState() {
  const [key, setKey] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [active, setActive] = useState(false);
  const toggle = useCallback(() => setActive((value) => !value), []);
  const value: SinceViewed = {
    available: text !== null,
    active: active && text !== null,
    toggle,
    text: active ? text : null,
  };
  return { value, key, setKey, setText, setActive };
}

export function useSinceViewedKey(
  state: ReturnType<typeof useSinceViewedState>,
  key: string | null,
): void {
  const { setKey, setText, setActive } = state;
  useEffect(() => {
    setKey(key);
    setText(null);
    if (!key) {
      setActive(false);
      return;
    }
    let current = true;
    void loadViewedSnapshot(key).then((text) => {
      if (current) setText(text);
      return undefined;
    });
    return () => {
      current = false;
    };
  }, [key, setActive, setKey, setText]);
}
