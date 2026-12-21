import { useEffect, useCallback } from "react";

/**
 * Guards navigation while a form has unsaved changes.
 *
 * When `isDirty` is `true`, this hook:
 * - Registers a `beforeunload` listener so the browser prompts before closing/reloading the tab.
 * - Registers a capture-phase `click` listener on `document` that intercepts clicks on
 *   navigation elements (`a[href]` and `[role="tab"]`) and asks for confirmation before leaving.
 *
 * It also returns a `confirmLeave` callback that can be invoked manually before programmatic
 * navigation to ask the user for confirmation.
 *
 * @param {boolean} isDirty - Whether the form currently has unsaved changes. When `false`, no
 *   listeners are attached and `confirmLeave` always resolves to `true`.
 * @returns {() => boolean} `confirmLeave` - A callback that returns `true` if it is safe to leave
 *   (form is not dirty or the user confirmed), or `false` if the user cancelled the prompt.
 *
 * @sideEffects
 * - Adds/removes a `window` `beforeunload` event listener while `isDirty` is `true`.
 * - Adds/removes a capture-phase `document` `click` event listener while `isDirty` is `true`.
 * - Calls `window.confirm` to prompt the user when leaving with unsaved changes.
 *
 * @example
 * ```tsx
 * function EditForm() {
 *   const [isDirty, setIsDirty] = useState(false);
 *   const confirmLeave = useDirtyPreroute(isDirty);
 *
 *   const handleCancel = () => {
 *     if (confirmLeave()) {
 *       navigate("/list");
 *     }
 *   };
 *
 *   return (
 *     <>
 *       <input onChange={() => setIsDirty(true)} />
 *       <button onClick={handleCancel}>Cancel</button>
 *     </>
 *   );
 * }
 * ```
 */
export function useDirtyPreroute(isDirty: boolean) {
  useEffect(() => {
    if (!isDirty) return;

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (!isDirty) return;

    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      // Intercept clicks on common navigation elements: TabBar (role="tab") and anchors
      const isNavTrigger = target.closest('a[href], [role="tab"]');
      if (isNavTrigger) {
        if (!window.confirm("You have unsaved changes. Are you sure you want to leave?")) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };

    // Use capture phase to intercept the click before it reaches the React event system
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, [isDirty]);

  const confirmLeave = useCallback(() => {
    if (!isDirty) return true;
    return window.confirm("You have unsaved changes. Are you sure you want to leave?");
  }, [isDirty]);

  return confirmLeave;
}