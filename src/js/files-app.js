/**
 * Lightweight GNOME Files (Nautilus) VFS Browser
 */
export class FilesApp {
  constructor(container, { vfs, onOpenInTerminal }) {
    this.container = container;
    this.vfs = vfs;
    this.onOpenInTerminal = onOpenInTerminal;
    this.cwd = '/home/user';
    this._buildUI();
    this.render();
  }

  _buildUI() {
    this.container.classList.add('files-app');
    this.container.innerHTML = '';

    const nav = document.createElement('div');
    nav.className = 'files-nav';

    this.upBtn = document.createElement('button');
    this.upBtn.type = 'button';
    this.upBtn.className = 'gnome-btn-sm';
    this.upBtn.textContent = 'Up';
    this.upBtn.addEventListener('click', () => {
      this.cwd = this.vfs.resolvePath(this.cwd, '..');
      this.render();
    });

    this.pathEl = document.createElement('span');
    this.pathEl.className = 'files-path';

    nav.append(this.upBtn, this.pathEl);

    this.gridEl = document.createElement('div');
    this.gridEl.className = 'files-grid';

    this.previewEl = document.createElement('pre');
    this.previewEl.className = 'files-preview';
    this.previewEl.textContent = 'Select a file to preview its contents.';

    this.container.append(nav, this.gridEl, this.previewEl);
  }

  render() {
    this.pathEl.textContent = this.cwd;
    const items = this.vfs.listDir(this.cwd) || [];
    this.gridEl.innerHTML = '';

    for (const item of items) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'file-tile';
      tile.innerHTML = `<span class="file-icon">${item.type === 'dir' ? '📁' : '📄'}</span><span class="file-name"></span>`;
      tile.querySelector('.file-name').textContent = item.name;
      tile.addEventListener('click', () => {
        const full = this.vfs.resolvePath(this.cwd, item.name);
        if (item.type === 'dir') {
          this.cwd = full;
          this.render();
        } else {
          const node = this.vfs.getNode(full);
          this.previewEl.textContent = node ? node.content : '';
        }
      });
      tile.addEventListener('dblclick', () => {
        if (item.type === 'file' && item.name.endsWith('.s') && this.onOpenInTerminal) {
          this.onOpenInTerminal(`run ${this.vfs.resolvePath(this.cwd, item.name)}`);
        }
      });
      this.gridEl.appendChild(tile);
    }
  }
}
