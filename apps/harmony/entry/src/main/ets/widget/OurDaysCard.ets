import { WidgetItem } from '../common/WidgetModel';
import { WidgetFormFit } from '../common/WidgetFormFit';

interface ReadItem { type: string; id: number; }

const storage: LocalStorage = new LocalStorage();
@Entry(storage)
@Component
struct OurDaysCard {
  @LocalStorageProp('title') title: string = '岁岁同页 · 桌面留言';
  @LocalStorageProp('body') @Watch('sourceChanged') body: string = '打开 App，接收对方的心意';
  @LocalStorageProp('caption') @Watch('sourceChanged') caption: string = '轻触打开桌面留言';
  @LocalStorageProp('messageItems') @Watch('sourceChanged') messageItems: string = '[]';
  @LocalStorageProp('unreadCount') @Watch('sourceChanged') unreadCount: number = 0;
  @LocalStorageProp('target') target: string = 'notes';
  @LocalStorageProp('owner') @Watch('sourceChanged') owner: number = 0;
  @LocalStorageProp('hasItem') @Watch('sourceChanged') hasItem: boolean = false;
  @LocalStorageProp('preset') preset: string = 'rose';
  @LocalStorageProp('photo') photo: string = '';
  @LocalStorageProp('textColor') textColor: string = '#30252C';
  @LocalStorageProp('titleColor') titleColor: string = '#63364E';
  @LocalStorageProp('captionColor') captionColor: string = '#264A40';
  @LocalStorageProp('overlayColor') overlayColor: string = '#1FFFFFFF';
  @LocalStorageProp('refreshing') @Watch('sourceChanged') refreshing: boolean = false;
  @LocalStorageProp('reading') @Watch('sourceChanged') reading: boolean = false;
  @LocalStorageProp('readFailed') @Watch('sourceChanged') readFailed: boolean = false;
  @State topInset: number = 12;
  @State fitReady: boolean = false;
  @State fittedBody: string = '';
  @State fittedFont: number = 13;
  @State fittedCount: number = 0;
  @State fittedItems: string = '[]';
  @State probeActive: boolean = false;
  @State probeToken: number = 0;
  @State probeText: string = '';
  @State probeFont: number = 13;
  @State probeWidth: number = 1;
  @State refreshAngle: number = 0;
  private fitter: WidgetFormFit | undefined = undefined;
  private activeSource: string = '';
  private completedSource: string = '';
  private runKey: string = '';
  private fitOwner: number = 0;
  private cardHeight: number = 0;
  private availableHeight: number = 0;
  private bodyWidth: number = 0;
  private bodyHeight: number = 0;
  private bodyFontUnit: number = 0;

  private statusText(): string {
    if (this.reading) return '正在标记已读…';
    if (this.readFailed) return '标记未成功，轻触重试';
    if (this.refreshing) return '正在刷新…';
    if (this.caption.startsWith('暂未同步')) return this.caption;
    return this.hasItem ? '' : this.caption;
  }
  private sourceKey(): string {
    return JSON.stringify([this.owner, this.hasItem, this.hasItem ? this.messageItems : this.body, this.unreadCount, this.statusText()]);
  }
  private sourceItems(): WidgetItem[] {
    if (!this.hasItem) return [{ id: 0, type: 'display', text: this.body, target: this.target }];
    try {
      const items: WidgetItem[] = JSON.parse(this.messageItems) as WidgetItem[];
      if (!Array.isArray(items) || items.some((item: WidgetItem) => !item || !['note', 'chat'].includes(item.type) || !Number.isSafeInteger(item.id) || item.id <= 0 || typeof item.text !== 'string')) return [];
      return items.slice(0, 8);
    } catch { return []; }
  }
  private sourceChanged(): void { this.beginFit(); }
  private beginFit(): void {
    const source: string = this.sourceKey();
    if (source !== this.activeSource) {
      this.activeSource = source; this.runKey = ''; this.fitReady = false; this.fitOwner = 0;
      this.fittedCount = 0; this.fittedItems = '[]'; this.probeActive = false; this.probeToken++;
    }
    if (this.probeWidth <= 1 || this.availableHeight <= 0 || this.cardHeight <= 0) return;
    const key: string = source + '|' + this.probeWidth + ':' + this.availableHeight + ':' + this.cardHeight;
    if (key === this.runKey && this.fitter) return;
    this.runKey = key; this.fitReady = false; this.fitOwner = 0;
    this.fitter = new WidgetFormFit(this.sourceItems(), this.hasItem, this.availableHeight, this.cardHeight);
    this.nextProbe();
  }
  private nextProbe(): void {
    const fitter: WidgetFormFit | undefined = this.fitter; if (!fitter) return;
    if (fitter.ready) {
      this.fittedBody = fitter.body; this.fittedFont = fitter.font;
      this.fittedCount = this.hasItem ? fitter.items.length : 0;
      this.fittedItems = JSON.stringify(this.hasItem ? fitter.items.map((item: WidgetItem): ReadItem => ({ type: item.type, id: item.id })) : []);
      this.fitOwner = this.owner; this.completedSource = this.activeSource; this.fitReady = true;
      // Keep the verified Text alive so a later system-font change can revoke read.
      this.probeActive = fitter.items.length > 0;
      return;
    }
    this.probeText = fitter.probeText; this.probeFont = fitter.probeFont;
    this.probeToken++; this.probeActive = true;
  }
  private measured(token: number, size: SizeOptions): void {
    if (token !== this.probeToken || this.sourceKey() !== this.activeSource || !this.fitter) return;
    const height: number = Number(size.height); if (!Number.isFinite(height) || height <= 0) return;
    if (this.fitter.ready) {
      if (Math.ceil(height) + 2 > this.availableHeight) { this.runKey = ''; this.beginFit(); }
      return;
    }
    this.fitter.accept(height);
    if (this.fitter.densityMeasured && this.topInset !== this.fitter.topInset) {
      this.topInset = this.fitter.topInset; this.fitReady = false; this.probeActive = false;
      this.probeToken++; this.runKey = ''; this.fitter = undefined; return;
    }
    this.nextProbe();
  }
  private bodySized(size: SizeOptions): void {
    this.probeWidth = Math.max(0, Math.floor(Number(size.width)));
    this.availableHeight = Math.max(0, Math.floor(Number(size.height)));
    this.bodyWidth = Math.floor(vp2px(this.probeWidth)); this.bodyHeight = Math.floor(vp2px(this.availableHeight));
    this.bodyFontUnit = Math.round(fp2px(1) * 100) / 100;
    if (!this.availableHeight || !this.probeWidth) { this.fitReady = false; this.probeActive = false; this.probeToken++; return; }
    this.beginFit();
  }
  private remaining(): number { return this.hasItem ? Math.max(0, this.unreadCount - (this.fitReady ? this.fittedCount : 0)) : 0; }
  aboutToAppear(): void { this.beginFit(); }

  private refreshCard(): void {
    this.refreshAngle += 360;
    postCardAction(this, { action: 'message', params: { widgetAction: 'refresh', width: String(this.bodyWidth || 0), height: String(this.bodyHeight || 0), font: String(this.bodyFontUnit || 0) } });
  }
  private readCard(): void {
    if (!this.hasItem || this.reading || !this.fitReady || this.fittedCount <= 0 || this.fitOwner !== this.owner || this.completedSource !== this.sourceKey()) return;
    postCardAction(this, { action: 'message', params: { widgetAction: 'read-batch', items: this.fittedItems, owner: String(this.owner) } });
  }

  build() {
    Stack() {
      if (this.photo) { Image(this.photo).width('100%').height('100%').objectFit(ImageFit.Cover) }
      else if (this.preset === 'dawn') { Image($r('app.media.widget_dawn')).width('100%').height('100%').objectFit(ImageFit.Cover) }
      else if (this.preset === 'hills') { Image($r('app.media.widget_hills')).width('100%').height('100%').objectFit(ImageFit.Cover) }
      else if (this.preset === 'moon') { Image($r('app.media.widget_moon')).width('100%').height('100%').objectFit(ImageFit.Cover) }
      Column() {
        Column() {
          Text(this.title).fontSize(12).fontWeight(FontWeight.Normal).fontColor(this.titleColor).maxLines(2).width('100%').margin({ bottom: 4 })
          Stack({ alignContent: Alignment.Start }) {
            Text(this.fitReady ? this.fittedBody : '…').fontSize(this.fitReady ? this.fittedFont : 13).fontWeight(FontWeight.Normal).fontColor(this.textColor).width('100%')
          }.layoutWeight(1).width('100%').clip(true).onSizeChange((_old: SizeOptions, size: SizeOptions) => this.bodySized(size))
          if (this.statusText()) { Text(this.statusText()).fontSize(11).fontWeight(FontWeight.Normal).fontColor(this.captionColor).maxLines(1).width('100%').margin({ top: 4 }) }
        }.alignItems(HorizontalAlign.Start).layoutWeight(1).width('100%')
        .onClick(() => { postCardAction(this, { action: 'router', abilityName: 'EntryAbility', params: { widgetTarget: this.target, widgetOwner: String(this.owner) } }); })
        Row() {
          if (this.hasItem && this.fitReady && this.fittedCount > 0 && this.fitOwner === this.owner && this.completedSource === this.sourceKey()) {
            Button({ type: ButtonType.Normal }) {
              Text(this.reading ? '标记中…' : this.readFailed ? '↻ 重试' : this.fittedCount > 1 ? '✓ 已读' + this.fittedCount + '条' : '✓ 已读').fontSize(12).fontWeight(FontWeight.Normal).fontColor(this.captionColor).width('100%').textAlign(TextAlign.Start)
            }.padding(0).backgroundColor(Color.Transparent).borderRadius(0).layoutWeight(1).height(32).enabled(!this.reading).onClick(() => this.readCard())
          } else { Blank().layoutWeight(1) }
          if (this.remaining() > 0) {
            Text(this.remaining() > 99 ? '+99+' : '+' + this.remaining()).fontSize(10).fontColor(this.captionColor).maxLines(1).width(24).accessibilityText('还有' + this.remaining() + '条未展示')
          }
          Stack() { Text('↻').fontSize(20).fontWeight(FontWeight.Normal).fontColor(this.captionColor).rotate({ angle: this.refreshAngle }).animation({ duration: 800, curve: Curve.Linear }) }
          .width(36).height(32).onClick(() => this.refreshCard())
        }.width('100%').alignItems(VerticalAlign.Center)
      }.padding({ top: this.topInset, right: 14, bottom: 10, left: 14 }).width('100%').height('100%').backgroundColor(this.overlayColor)
      // A one-item List gives Text its natural, unbounded height. It is not a
      // visible scroll surface and cannot intercept touches or accessibility.
      if (this.probeActive && this.probeWidth > 1) {
        List() {
          ForEach([this.probeToken], (token: number) => {
            ListItem() {
              Text(this.probeText).fontSize(this.probeFont).fontWeight(FontWeight.Normal).width('100%').onSizeChange((_old: SizeOptions, size: SizeOptions) => this.measured(token, size))
            }.padding(0).width('100%')
          }, (token: number) => String(token))
        }.padding(0).width(this.probeWidth).height(1).position({ x: 0, y: 0 }).opacity(0).enabled(false).accessibilityLevel('no-hide-descendants')
      }
    }.width('100%').height('100%').backgroundColor('#F3E4EC').onSizeChange((_old: SizeOptions, size: SizeOptions) => {
      this.cardHeight = Math.max(0, Math.floor(Number(size.height))); this.beginFit();
    })
  }
}
