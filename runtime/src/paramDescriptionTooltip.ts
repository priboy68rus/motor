export class ParamDescriptionTooltip {
  private panel: HTMLElement;
  private active?: { button: HTMLButtonElement; pinned: boolean };
  private listeners?: AbortController;

  constructor(private root: HTMLElement) {
    this.panel = document.createElement("div");
    this.panel.className = "motor-param-description-tooltip";
    this.panel.id = `${root.id || "motor"}-param-description-tooltip`;
    this.panel.setAttribute("role", "tooltip");
    this.panel.hidden = true;
  }

  reset(): void {
    this.close();
    this.listeners?.abort();
    this.listeners = new AbortController();
    const { signal } = this.listeners;
    this.root.ownerDocument.body.append(this.panel);
    this.root.ownerDocument.addEventListener(
      "click",
      (event) => {
        const target = event.target as Node | null;
        if (!this.panel.contains(target) && !this.active?.button.contains(target)) {
          this.close();
        }
      },
      { signal },
    );
    this.root.ownerDocument.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape" || !this.active) return;
        const button = this.active.button;
        this.close();
        button.focus({ preventScroll: true });
      },
      { signal },
    );
    this.root.ownerDocument.addEventListener(
      "scroll",
      () => {
        if (this.active) this.position();
      },
      { capture: true, signal },
    );
    this.root.ownerDocument.defaultView?.addEventListener(
      "resize",
      () => {
        if (this.active) this.position();
      },
      { signal },
    );
  }

  attach(container: HTMLElement, label: string, description: string): void {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "motor-param-info";
    button.setAttribute("aria-label", `About ${label}`);
    button.setAttribute("aria-expanded", "false");
    button.innerHTML =
      '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">' +
      '<circle cx="8" cy="8" r="6.25" />' +
      '<path d="M8 7.2v3.6M8 4.9h.01" />' +
      "</svg>";

    const show = (pinned: boolean): void => {
      if (this.active && this.active.button !== button) {
        this.active.button.setAttribute("aria-expanded", "false");
        this.active.button.removeAttribute("aria-describedby");
      }
      this.active = { button, pinned };
      this.panel.textContent = description;
      this.panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
      button.setAttribute("aria-describedby", this.panel.id);
      this.position();
    };

    button.addEventListener("mouseenter", () => {
      if (this.active?.button === button && this.active.pinned) return;
      show(false);
    });
    button.addEventListener("mouseleave", () => {
      if (this.active?.button === button && !this.active.pinned) this.close();
    });
    button.addEventListener("focus", () => {
      if (this.active?.button === button && this.active.pinned) return;
      show(false);
    });
    button.addEventListener("blur", () => {
      if (this.active?.button === button && !this.active.pinned) this.close();
    });
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.active?.button === button && this.active.pinned) {
        this.close();
      } else {
        show(true);
      }
    });
    container.append(button);
  }

  attachHover(button: HTMLButtonElement, description: string): void {
    const show = (): void => {
      if (this.active && this.active.button !== button) {
        this.active.button.setAttribute("aria-expanded", "false");
        this.active.button.removeAttribute("aria-describedby");
      }
      this.active = { button, pinned: false };
      this.panel.textContent = description;
      this.panel.hidden = false;
      button.setAttribute("aria-describedby", this.panel.id);
      this.position();
    };
    button.addEventListener("mouseenter", show);
    button.addEventListener("mouseleave", () => {
      if (this.active?.button === button) this.close();
    });
    button.addEventListener("focus", show);
    button.addEventListener("blur", () => {
      if (this.active?.button === button) this.close();
    });
  }

  private position(): void {
    if (!this.active || this.panel.hidden) return;
    const { button } = this.active;
    if (!button.isConnected || button.closest("[hidden]")) {
      this.close();
      return;
    }
    const view = this.root.ownerDocument.defaultView!;
    const anchor = button.getBoundingClientRect();
    const bounds = this.panel.getBoundingClientRect();
    const idealLeft = anchor.left + anchor.width / 2 - bounds.width / 2;
    const left = Math.max(8, Math.min(idealLeft, view.innerWidth - bounds.width - 8));
    const below = view.innerHeight - anchor.bottom - 12;
    const above = anchor.top - 12;
    const placeAbove = bounds.height > below && above > below;
    const top = placeAbove ? anchor.top - bounds.height - 6 : anchor.bottom + 6;
    this.panel.style.left = `${left}px`;
    this.panel.style.top = `${Math.max(8, Math.min(top, view.innerHeight - bounds.height - 8))}px`;
  }

  close(): void {
    if (this.active) {
      this.active.button.setAttribute("aria-expanded", "false");
      this.active.button.removeAttribute("aria-describedby");
    }
    this.active = undefined;
    this.panel.hidden = true;
  }
}
