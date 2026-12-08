/**
 * On-demand help: a small "?" button beside a control group's heading that
 * shows or hides an inline panel of explanation.
 *
 * Markup (one per control group):
 *   <div class="control-group">
 *     <div class="group-head">
 *       <h3 id="x-title">…</h3>
 *       <button type="button" class="help-btn" aria-expanded="false"
 *         aria-controls="x-help" aria-label="About …">?</button>
 *     </div>
 *     <div class="help" id="x-help" hidden>…</div>
 *     …controls…
 *   </div>
 *
 * The button is a native <button>, so Enter, Space, click and tap toggle it.
 * Escape anywhere in the group (the panel, the button, or the group's other
 * controls) closes an open panel and returns focus to its button. Several
 * panels may be open at once.
 */
export function setupHelp(root: ParentNode = document): void {
  for (const btn of root.querySelectorAll<HTMLButtonElement>('.help-btn[aria-controls]')) {
    const panel = document.getElementById(btn.getAttribute('aria-controls') ?? '');
    if (!panel) continue;
    const isOpen = () => btn.getAttribute('aria-expanded') === 'true';
    const set = (open: boolean) => {
      btn.setAttribute('aria-expanded', String(open));
      panel.hidden = !open;
    };
    set(isOpen());
    btn.addEventListener('click', () => set(!isOpen()));
    const scope = btn.closest('.control-group') ?? panel;
    scope.addEventListener('keydown', (ev) => {
      const e = ev as KeyboardEvent;
      if (e.key !== 'Escape' || !isOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      set(false);
      btn.focus();
    });
  }
}
