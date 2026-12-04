import { LengthMetrics } from '@kit.ArkUI';
import { accentColorResource, MotionStyle, motionPresetOf, onAccentColorResource, ThemeAccent } from '../model/AppearanceConfig';
import { fetchNativeActivityFeed, NativeActivityItem, NativeActivityPage } from '../model/ThreadsNativeClient';
import { SESSION_LOGGED_IN_KEY } from '../model/ThreadsSessionManager';

export interface ActivityEntry {
  id: string;
  author: string;
  body: string;
  kind: string;
  postId?: string;
}

@Component
export struct ActivityPane {
  @Prop entries: ActivityEntry[] = [];
  @Prop themeAccent: ThemeAccent = 'ink';
  @Prop motionStyle: MotionStyle = 'fluid';
  onOpen: (entry: ActivityEntry) => void = (_entry: ActivityEntry): void => {};
  onOpenLogin: () => void = (): void => {};
  onOpenAuthor: (username: string) => void = (_username: string): void => {};
  @StorageProp(SESSION_LOGGED_IN_KEY) @Watch('onSessionChanged') private sessionLoggedIn: boolean = false;
  @State private filter: string = 'all';
  @State private liveItems: NativeActivityItem[] = [];
  @State private liveLoading: boolean = false;
  @State private liveRefreshing: boolean = false;
  @State private liveError: string = '';
  private requestSerial: number = 0;

  aboutToAppear(): void {
    if (this.sessionLoggedIn) { this.loadLiveActivity(false); }
  }

  private onSessionChanged(): void {
    if (this.sessionLoggedIn) {
      this.loadLiveActivity(false);
    } else {
      this.requestSerial += 1;
      this.liveItems = [];
      this.liveError = '';
      this.liveLoading = false;
      this.liveRefreshing = false;
    }
  }

  private async loadLiveActivity(fromPull: boolean): Promise<void> {
    if (!this.sessionLoggedIn || (this.liveLoading && !fromPull)) { return; }
    const attempt: number = ++this.requestSerial;
    this.liveLoading = true;
    if (fromPull) { this.liveRefreshing = true; }
    this.liveError = '';
    try {
      const page: NativeActivityPage = await fetchNativeActivityFeed(25);
      if (attempt !== this.requestSerial) { return; }
      this.liveItems = page.items;
      this.liveError = page.error;
    } catch (_error) {
      if (attempt === this.requestSerial) { this.liveError = '暂时无法同步 Threads 互动通知。'; }
    } finally {
      if (attempt === this.requestSerial) {
        this.liveLoading = false;
        this.liveRefreshing = false;
      }
    }
  }

  private visibleLiveItems(): NativeActivityItem[] {
    if (this.filter === 'all') { return this.liveItems; }
    return this.liveItems.filter((item: NativeActivityItem): boolean => item.kind === this.filter);
  }

  private visibleEntries(): ActivityEntry[] {
    return this.entries.filter((entry: ActivityEntry) => {
      const localKind = entry.kind === 'like' || entry.kind === 'save' || entry.kind === 'reply';
      return localKind && (this.filter === 'all' || entry.kind === this.filter);
    });
  }

  private kindLabel(kind: string): string {
    if (kind === 'like') { return '点赞'; }
    if (kind === 'save') { return '收藏'; }
    if (kind === 'follow') { return '关注'; }
    if (kind === 'mention') { return '提及'; }
    if (kind === 'repost') { return '转发'; }
    if (kind === 'quote') { return '引用'; }
    return '回复';
  }

  private emptyMessage(): string {
    if (this.filter === 'all') {
      return '还没有本机动态。你在此设备上的点赞、收藏和回复会显示在这里。';
    }
    return `还没有本机${this.kindLabel(this.filter)}记录。`;
  }

  private kindSymbol(kind: string): Resource {
    if (kind === 'like') { return $r('sys.symbol.heart_fill'); }
    if (kind === 'save') { return $r('sys.symbol.bookmark_fill'); }
    if (kind === 'follow') { return $r('sys.symbol.person_fill'); }
    return $r('sys.symbol.message');
  }

  @Builder
  FilterButton(kind: string, label: string) {
    Button(label, { type: ButtonType.Capsule })
      .constraintSize({ minWidth: 48, minHeight: 48 })
      .padding({ left: 16, right: 16, top: 10, bottom: 10 })
      .fontSize(14)
      .fontColor(this.filter === kind ? onAccentColorResource(this.themeAccent) : $r('app.color.timeline_text_body'))
      .backgroundColor(this.filter === kind ? accentColorResource(this.themeAccent) : $r('app.color.timeline_toolbar_button'))
      .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
      .accessibilitySelected(this.filter === kind)
      .onClick(() => { this.filter = kind; })
  }

  @Builder
  ActivityCard(entry: ActivityEntry) {
    Row({ space: 12 }) {
      Stack() {
        Circle().width(40).height(40).fill($r('app.color.timeline_surface_muted'))
        SymbolGlyph(this.kindSymbol(entry.kind)).fontSize('18vp')
          .fontColor([entry.kind === 'like' ? $r('app.color.timeline_like') : accentColorResource(this.themeAccent)])
      }.width(40).height(40)
      Column({ space: 6 }) {
        Row({ space: 6 }) {
          Text(entry.author).fontSize(16).fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.timeline_text_primary')).wordBreak(WordBreak.BREAK_WORD)
          Text('· ' + this.kindLabel(entry.kind)).fontSize(13)
            .fontColor($r('app.color.timeline_text_secondary'))
        }.width('100%')
        Text(entry.body).width('100%').fontSize(15).maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor($r('app.color.timeline_text_body')).wordBreak(WordBreak.BREAK_WORD)
        Button({ type: ButtonType.Normal }) {
          Text('查看串文').fontSize(14).fontWeight(FontWeight.Medium)
            .fontColor(accentColorResource(this.themeAccent))
        }
        .id('activity-entry-' + entry.id).constraintSize({ minWidth: 48, minHeight: 44, maxWidth: '100%' })
        .padding({ left: 12, right: 12, top: 6, bottom: 6 }).borderRadius(12)
        .backgroundColor($r('app.color.timeline_surface_muted'))
        .accessibilityText(`查看${entry.author}的帖子详情`)
        .onClick(() => { this.onOpen(entry); })
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
    }
    .width('100%').alignItems(VerticalAlign.Top).padding(16).borderRadius(18)
    .backgroundColor($r('app.color.timeline_surface'))
  }

  @Builder
  LiveActivityCard(item: NativeActivityItem) {
    Row({ space: 12 }) {
      Stack() {
        Circle().width(40).height(40).fill($r('app.color.timeline_surface_muted'))
        SymbolGlyph(this.kindSymbol(item.kind)).fontSize('18vp')
          .fontColor([item.kind === 'like' ? $r('app.color.timeline_like') : accentColorResource(this.themeAccent)])
      }.width(40).height(40)
      Column({ space: 6 }) {
        Row({ space: 6 }) {
          Text('@' + item.username).fontSize(16).fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.timeline_text_primary')).wordBreak(WordBreak.BREAK_WORD)
          Text('· ' + this.kindLabel(item.kind)).fontSize(13)
            .fontColor($r('app.color.timeline_text_secondary'))
        }.width('100%')
        Text(item.text).width('100%').fontSize(15).maxLines(3).textOverflow({ overflow: TextOverflow.Ellipsis })
          .fontColor($r('app.color.timeline_text_body')).wordBreak(WordBreak.BREAK_WORD)
        Button('查看作者主页').id('activity-live-' + item.id).buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 44 }).padding({ left: 10, right: 10 })
          .backgroundColor($r('app.color.timeline_surface_muted'))
          .fontColor(accentColorResource(this.themeAccent))
          .onClick(() => { this.onOpenAuthor(item.username); })
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
    }
    .width('100%').alignItems(VerticalAlign.Top).padding(16).borderRadius(18)
    .backgroundColor($r('app.color.timeline_surface'))
  }

  build() {
    Column() {
      Refresh({ refreshing: $$this.liveRefreshing }) {
        List({ space: 12 }) {
          ListItem() {
            Column({ space: 12 }) {
              Text('动态')
                .fontSize(30)
                .fontWeight(FontWeight.Bold)
                .fontColor($r('app.color.timeline_text_primary'))
              if (!this.sessionLoggedIn) {
                Row({ space: 12 }) {
                  Column({ space: 2 }) {
                    Text('同步 Threads 互动通知').fontSize(15).fontWeight(FontWeight.Medium)
                      .fontColor($r('app.color.timeline_text_primary'))
                    Text('连接账号后可接收提及、回复与关注提醒').fontSize(13)
                      .fontColor($r('app.color.timeline_text_secondary'))
                  }.layoutWeight(1).alignItems(HorizontalAlign.Start)
                  Button('连接账号').id('activity-login').buttonStyle(ButtonStyleMode.TEXTUAL)
                    .constraintSize({ minHeight: 44 }).padding({ left: 14, right: 14 })
                    .backgroundColor(accentColorResource(this.themeAccent))
                    .fontColor(onAccentColorResource(this.themeAccent))
                    .onClick(() => { this.onOpenLogin(); })
                }.width('100%').padding(14).borderRadius(16).backgroundColor($r('app.color.timeline_surface'))
              }
              Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
                this.FilterButton('all', '全部')
                this.FilterButton('reply', '回复')
                this.FilterButton('like', '点赞')
                if (this.sessionLoggedIn) {
                  this.FilterButton('follow', '关注')
                  this.FilterButton('mention', '提及')
                }
                this.FilterButton('save', '收藏')
              }.width('100%')
            }
            .width('100%')
            .alignItems(HorizontalAlign.Start)
            .padding({ top: 18, bottom: 4 })
          }
          if (this.sessionLoggedIn && this.liveError.length > 0 && this.liveItems.length === 0) {
            ListItem() {
              Column({ space: 8 }) {
                Text(this.liveError).width('100%').fontSize(14).fontColor($r('app.color.timeline_text_secondary'))
                Button('重试同步').id('activity-retry-live').buttonStyle(ButtonStyleMode.TEXTUAL)
                  .constraintSize({ minHeight: 44 }).fontColor(accentColorResource(this.themeAccent))
                  .onClick(() => { this.loadLiveActivity(false); })
              }.width('100%').alignItems(HorizontalAlign.Start).padding(16).borderRadius(18)
                .backgroundColor($r('app.color.timeline_surface'))
            }
          }
          if (this.sessionLoggedIn && this.visibleLiveItems().length > 0) {
            ForEach(this.visibleLiveItems(), (item: NativeActivityItem) => {
              ListItem() { this.LiveActivityCard(item) }
            }, (item: NativeActivityItem) => item.id)
          }
          if (this.visibleEntries().length === 0 && (!this.sessionLoggedIn || this.visibleLiveItems().length === 0)) {
            ListItem() {
              Text(this.emptyMessage())
                .width('100%')
                .fontSize(15)
                .fontColor($r('app.color.timeline_text_secondary'))
                .padding(16)
                .borderRadius(20)
                .backgroundColor($r('app.color.timeline_surface'))
            }
          } else {
            ForEach(this.visibleEntries(), (entry: ActivityEntry) => {
              ListItem() { this.ActivityCard(entry) }
            }, (entry: ActivityEntry) => entry.id)
          }
        }
        .width('100%')
        .layoutWeight(1)
        .constraintSize({ maxWidth: 640 })
        .padding({ left: 18, right: 18, bottom: 20 })
        .scrollBar(BarState.Auto)
      }.width('100%').layoutWeight(1).onRefreshing(() => { this.loadLiveActivity(true); })
    }
    .width('100%')
    .height('100%')
    .backgroundColor($r('app.color.timeline_background'))
  }
}
