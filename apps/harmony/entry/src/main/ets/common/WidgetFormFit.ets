import { WidgetItem } from './WidgetModel';

/** Only native Text onSizeChange heights may advance this controller. */
export class WidgetFormFit {
  probeText: string = '';
  probeFont: number = 13;
  topInset: number = 16;
  densityMeasured: boolean = false;
  ready: boolean = false;
  body: string = '这条内容较长，轻触打开查看全文';
  font: number = 13;
  items: WidgetItem[] = [];
  private phase: string = 'density';
  private count: number = 0;
  private minimum: number = 13;
  private accepted: string = '';
  private growIndex: number = 0;
  private sizes: number[] = [18, 17, 16, 15, 14, 13, 12, 11];

  private source: WidgetItem[] = [];
  private messages: boolean = true;
  availableHeight: number = 0;
  private cardHeight: number = 0;
  constructor(source: WidgetItem[], messages: boolean, availableHeight: number, cardHeight: number) {
    this.source = source.slice(0, 8); this.messages = messages; this.availableHeight = availableHeight; this.cardHeight = cardHeight;
    if (!this.source.length) { this.ready = true; this.body = '轻触打开查看消息'; return; }
    this.probeText = this.join(this.source.length);
  }
  private join(count: number): string {
    return this.source.slice(0, count).map((item: WidgetItem) => (this.messages ? '• ' : '') + item.text).join('\n');
  }
  private grow(): void {
    this.phase = 'grow'; this.growIndex = 0; this.probeText = this.accepted; this.probeFont = this.sizes[0];
  }
  accept(height: number): void {
    if (this.ready || !Number.isFinite(height) || height <= 0) return;
    const fits: boolean = Math.ceil(height) + 2 <= this.availableHeight;
    if (this.phase === 'density') {
      this.topInset = height > this.cardHeight * .45 ? 8 : 16; this.densityMeasured = true;
      this.phase = 'minimum'; this.probeText = this.join(1); this.probeFont = 13; return;
    }
    if (this.phase === 'minimum') {
      if (!fits) {
        if (this.probeFont === 13) { this.probeFont = 11; return; }
        this.ready = true; return;
      }
      this.minimum = this.probeFont; this.count = 1; this.accepted = this.probeText;
      if (this.source.length === 1) this.grow();
      else { this.phase = 'prefix'; this.probeText = this.join(2); }
      return;
    }
    if (this.phase === 'prefix') {
      if (!fits) { this.grow(); return; }
      this.count++; this.accepted = this.probeText;
      if (this.count === this.source.length) this.grow();
      else this.probeText = this.join(this.count + 1);
      return;
    }
    if (fits) {
      this.ready = true; this.body = this.accepted; this.font = this.probeFont; this.items = this.source.slice(0, this.count); return;
    }
    this.growIndex++;
    if (this.growIndex < this.sizes.length && this.sizes[this.growIndex] >= this.minimum) this.probeFont = this.sizes[this.growIndex];
    else {
      // A system font can finish loading while probes are in flight. Recheck it.
      this.phase = 'minimum'; this.count = 0; this.probeText = this.join(1); this.probeFont = 13;
    }
  }
}
