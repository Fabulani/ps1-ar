export interface StatusAction {
  label: string;
  run: () => void;
}

let el: HTMLDivElement | null = null;

/** Full-screen on-screen message (camera errors etc.). Visible to users, queryable by e2e via data-testid. */
export function showStatus(message: string, action?: StatusAction): void {
  hideStatus();
  const box = document.createElement('div');
  box.dataset.testid = 'status';
  box.setAttribute('role', 'alert');
  Object.assign(box.style, {
    position: 'fixed', inset: '0', zIndex: '2000', display: 'flex', flexDirection: 'column',
    alignItems: 'center', justifyContent: 'center', gap: '16px', padding: '24px',
    background: 'rgba(16,16,24,0.92)', color: '#f0f0f8', font: '16px/1.4 system-ui, sans-serif', textAlign: 'center',
  });
  const text = document.createElement('p');
  text.textContent = message;
  text.style.maxWidth = '32em';
  text.style.margin = '0';
  box.appendChild(text);
  if (action) {
    const btn = document.createElement('button');
    btn.textContent = action.label;
    Object.assign(btn.style, {
      font: 'inherit', padding: '10px 22px', borderRadius: '6px', border: '1px solid #8888aa',
      background: '#2a2a40', color: 'inherit', cursor: 'pointer',
    });
    btn.addEventListener('click', action.run);
    box.appendChild(btn);
  }
  document.body.appendChild(box);
  el = box;
}

export function hideStatus(): void {
  el?.remove();
  el = null;
}
