/**
 * One of Nero's style sheets, in the document or in a shadow root.
 *
 * A `<style>` element is used where the page allows it, because its cascade
 * layer then comes before the page's own. WebKit applies a page's Content
 * Security Policy to content scripts (Chromium does not): on a page that
 * forbids inline styles the element gets no sheet, and a constructed style
 * sheet, which no policy covers, is adopted instead.
 */
export class NeroSheet {
  /** The `<style>` element, or null once a constructed sheet replaced it. */
  private element: HTMLStyleElement | null;
  private constructed: CSSStyleSheet | null = null;

  constructor(
    private readonly scope: Document | ShadowRoot,
    parent: ParentNode,
    css: string,
    attributes: Readonly<Record<string, string>>,
    /** First among the parent's children, or last. */
    first = false,
  ) {
    const element = (scope.ownerDocument ?? (scope as Document)).createElement("style");
    for (const [name, value] of Object.entries(attributes)) {
      element.setAttribute(name, value);
    }
    element.textContent = css;
    if (first) {
      parent.prepend(element);
    } else {
      parent.append(element);
    }
    this.element = element;
    // A connected <style> without a sheet was refused by the page's policy.
    if (element.isConnected && element.sheet === null) {
      this.adopt(css);
    }
  }

  private adopt(css: string): void {
    try {
      if (!this.scope.adoptedStyleSheets) {
        return;
      }
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      this.constructed = sheet;
      this.attach();
    } catch {
      // No constructed sheets here: `refused` tells the caller.
      this.constructed = null;
      return;
    }
    this.element?.remove();
    this.element = null;
  }

  /** The `<style>` element, while one is in use. */
  get node(): HTMLStyleElement | null {
    return this.element;
  }

  get sheet(): CSSStyleSheet | null {
    return this.constructed ?? this.element?.sheet ?? null;
  }

  /** True when neither kind of sheet could be applied to this page. */
  get refused(): boolean {
    return this.constructed === null && this.element?.isConnected === true && !this.element.sheet;
  }

  /** True when this sheet is a constructed one, which only `attach` can restore. */
  get isConstructed(): boolean {
    return this.constructed !== null;
  }

  get isConnected(): boolean {
    if (this.constructed) {
      return this.scope.adoptedStyleSheets.includes(this.constructed);
    }
    return this.element?.isConnected === true;
  }

  /** Re-adopts a constructed sheet that page code dropped from the list. */
  attach(): void {
    if (this.constructed && !this.scope.adoptedStyleSheets.includes(this.constructed)) {
      this.scope.adoptedStyleSheets = [...this.scope.adoptedStyleSheets, this.constructed];
    }
  }

  setText(css: string): void {
    if (this.constructed) {
      this.constructed.replaceSync(css);
    } else if (this.element) {
      this.element.textContent = css;
    }
  }

  insert(rule: string): void {
    try {
      const sheet = this.sheet;
      if (sheet) {
        sheet.insertRule(rule, sheet.cssRules.length);
        return;
      }
    } catch {
      // Fall through to the text fallback.
    }
    this.element?.append(rule);
  }

  set disabled(disabled: boolean) {
    const sheet = this.sheet;
    if (sheet) {
      sheet.disabled = disabled;
    }
  }

  remove(): void {
    if (this.constructed) {
      const constructed = this.constructed;
      this.scope.adoptedStyleSheets = this.scope.adoptedStyleSheets.filter(
        (sheet) => sheet !== constructed,
      );
    }
    this.element?.remove();
  }
}
