import { useEffect } from "react";

// Handle the first press outside a non-modal inspector. A modal editor or
// confirmation owns its backdrop and must not discard the underlying target.
export function useDismiss(enabled, selector, close) {
  useEffect(() => {
    if (!enabled) return;
    function outside(event) {
      if (event.button !== 0 || document.querySelector("dialog[open]")) return;
      if (!event.target.closest(selector + ",button,a,input,select,textarea,summary,label,[role=button]")) close();
    }
    function escape(event) {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) close();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [enabled, selector, close]);
}
