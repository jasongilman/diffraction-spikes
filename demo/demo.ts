// Demo page behaviour: page theme switch (propagated to every <spike-telescope>)
// and copy buttons for the embed snippets.

type Choice = 'auto' | 'light' | 'dark';
const STORAGE_KEY = 'st-demo-theme';

function applyTheme(choice: Choice): void {
  const root = document.documentElement;
  if (choice === 'auto') delete root.dataset.theme;
  else root.dataset.theme = choice;
  for (const el of document.querySelectorAll('spike-telescope')) {
    if (choice === 'auto') el.removeAttribute('theme');
    else el.setAttribute('theme', choice);
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]')) {
    b.setAttribute('aria-pressed', String(b.dataset.themeChoice === choice));
  }
  try {
    if (choice === 'auto') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    /* storage may be unavailable */
  }
}

function savedTheme(): Choice {
  try {
    const t = localStorage.getItem(STORAGE_KEY);
    if (t === 'light' || t === 'dark') return t;
  } catch {
    /* ignore */
  }
  return 'auto';
}

applyTheme(savedTheme());
for (const b of document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]')) {
  b.addEventListener('click', () => applyTheme(b.dataset.themeChoice as Choice));
}

for (const button of document.querySelectorAll<HTMLButtonElement>('.snippet .copy')) {
  button.addEventListener('click', async () => {
    const code = button.closest('.snippet')?.querySelector('code')?.textContent ?? '';
    try {
      await navigator.clipboard.writeText(code);
      button.textContent = 'Copied';
    } catch {
      // Clipboard API unavailable (e.g. insecure context): select the text instead.
      const range = document.createRange();
      const node = button.closest('.snippet')?.querySelector('code');
      if (node) {
        range.selectNodeContents(node);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
      }
      button.textContent = 'Press Ctrl+C';
    }
    setTimeout(() => (button.textContent = 'Copy'), 1600);
  });
}
