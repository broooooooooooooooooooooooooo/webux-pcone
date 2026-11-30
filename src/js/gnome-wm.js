/**
 * Lightweight GNOME 46 Window Manager
 * Hardware-composited window dragging, resizing, maximize/minimize, focus stacking,
 * and Activities overview toggle.
 */
export class GnomeWM {
  constructor(workspaceEl, dockEl) {
    this.workspaceEl = workspaceEl;
    this.dockEl = dockEl;
    this.windows = new Map();
    this.zCounter = 10;
    this.overviewActive = false;
  }

  createWindow({ id, title, x, y, width, height, open = true, onFocus, onToggleVisible }) {
    const win = document.createElement('section');
    win.className = 'gnome-window' + (open ? '' : ' hidden');
    win.dataset.winId = id;
    win.style.left = `${x}px`;
    win.style.top = `${y}px`;
    win.style.width = `${width}px`;
    win.style.height = `${height}px`;
    win.style.zIndex = String(++this.zCounter);

    const header = document.createElement('header');
    header.className = 'win-header';

    const titleEl = document.createElement('span');
    titleEl.className = 'win-title';
    titleEl.textContent = title;

    const controls = document.createElement('div');
    controls.className = 'win-controls';

    const minBtn = document.createElement('button');
    minBtn.type = 'button';
    minBtn.className = 'win-ctrl-btn';
    minBtn.title = 'Minimize';
    minBtn.textContent = '−';

    const maxBtn = document.createElement('button');
    maxBtn.type = 'button';
    maxBtn.className = 'win-ctrl-btn';
    maxBtn.title = 'Maximize';
    maxBtn.textContent = '□';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'win-ctrl-btn win-close';
    closeBtn.title = 'Close';
    closeBtn.textContent = '×';

    controls.append(minBtn, maxBtn, closeBtn);
    header.append(titleEl, controls);

    const body = document.createElement('div');
    body.className = 'win-body';

    const resizeHandle = document.createElement('div');
    resizeHandle.className = 'win-resize-handle';

    win.append(header, body, resizeHandle);
    this.workspaceEl.appendChild(win);

    const state = {
      id,
      el: win,
      body,
      maximized: false,
      prevRect: null,
      visible: open,
      onFocus,
      onToggleVisible,
    };
    this.windows.set(id, state);

    // Focus on mousedown
    win.addEventListener('mousedown', () => this.focus(id));

    // Dragging
    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('.win-controls') || state.maximized) return;
      this.focus(id);
      const startX = e.clientX;
      const startY = e.clientY;
      const origLeft = win.offsetLeft;
      const origTop = win.offsetTop;

      const onMove = (ev) => {
        const nx = Math.max(0, origLeft + (ev.clientX - startX));
        const ny = Math.max(0, origTop + (ev.clientY - startY));
        win.style.left = `${nx}px`;
        win.style.top = `${ny}px`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    header.addEventListener('dblclick', (e) => {
      if (!e.target.closest('.win-controls')) this.toggleMaximize(id);
    });

    // Resizing
    resizeHandle.addEventListener('mousedown', (e) => {
      if (state.maximized) return;
      e.stopPropagation();
      const startX = e.clientX;
      const startY = e.clientY;
      const origW = win.offsetWidth;
      const origH = win.offsetHeight;

      const onMove = (ev) => {
        win.style.width = `${Math.max(340, origW + (ev.clientX - startX))}px`;
        win.style.height = `${Math.max(240, origH + (ev.clientY - startY))}px`;
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });

    minBtn.addEventListener('click', () => this.hide(id));
    maxBtn.addEventListener('click', () => this.toggleMaximize(id));
    closeBtn.addEventListener('click', () => this.hide(id));

    this._syncDockDots();
    return body;
  }

  focus(id) {
    const st = this.windows.get(id);
    if (!st) return;
    if (this.overviewActive) this.setOverview(false);
    st.el.style.zIndex = String(++this.zCounter);
    for (const [k, w] of this.windows.entries()) {
      w.el.classList.toggle('focused', k === id);
    }
    if (st.onFocus) st.onFocus();
  }

  show(id) {
    const st = this.windows.get(id);
    if (!st) return;
    st.visible = true;
    st.el.classList.remove('hidden');
    if (st.onToggleVisible) st.onToggleVisible(true);
    this.focus(id);
    this._syncDockDots();
  }

  hide(id) {
    const st = this.windows.get(id);
    if (!st) return;
    st.visible = false;
    st.el.classList.add('hidden');
    if (st.onToggleVisible) st.onToggleVisible(false);
    this._syncDockDots();
  }

  toggle(id) {
    const st = this.windows.get(id);
    if (!st) return;
    if (!st.visible) this.show(id);
    else if (st.el.classList.contains('focused')) this.hide(id);
    else this.focus(id);
  }

  toggleMaximize(id) {
    const st = this.windows.get(id);
    if (!st) return;
    if (!st.maximized) {
      st.prevRect = {
        left: st.el.style.left,
        top: st.el.style.top,
        width: st.el.style.width,
        height: st.el.style.height,
      };
      st.el.classList.add('maximized');
      st.maximized = true;
    } else {
      st.el.classList.remove('maximized');
      if (st.prevRect) {
        st.el.style.left = st.prevRect.left;
        st.el.style.top = st.prevRect.top;
        st.el.style.width = st.prevRect.width;
        st.el.style.height = st.prevRect.height;
      }
      st.maximized = false;
    }
  }

  setOverview(active) {
    this.overviewActive = active;
    this.workspaceEl.classList.toggle('overview', active);
  }

  _syncDockDots() {
    if (!this.dockEl) return;
    for (const btn of this.dockEl.querySelectorAll('[data-app]')) {
      const id = btn.dataset.app;
      const st = this.windows.get(id);
      btn.classList.toggle('running', Boolean(st && st.visible));
    }
  }
}
