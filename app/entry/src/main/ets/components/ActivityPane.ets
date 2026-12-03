import { LengthMetrics } from '@kit.ArkUI';
import { accentColorResource, MotionStyle, motionPresetOf, onAccentColorResource, ThemeAccent } from '../model/AppearanceConfig';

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
  @State private filter: string = 'all';

  private visibleEntries(): ActivityEntry[] {
    return this.entries.filter((entry: ActivityEntry) => {
      const localKind = entry.kind === 'like' || entry.kind === 'save' || entry.kind === 'reply';
      return localKind && (this.filter === 'all' || entry.kind === this.filter);
    });
  }

  private kindLabel(kind: string): string {
    if (kind === 'like') {
      return '点赞';
    }
    if (kind === 'save') {
      return '收藏';
    }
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

  build() {
    Column() {
      List({ space: 12 }) {
        ListItem() {
          Column({ space: 12 }) {
            Text('动态')
              .fontSize(30)
              .fontWeight(FontWeight.Bold)
              .fontColor($r('app.color.timeline_text_primary'))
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
            Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
              this.FilterButton('all', '全部')
              this.FilterButton('like', '点赞')
              this.FilterButton('save', '收藏')
              this.FilterButton('reply', '回复')
            }.width('100%')
          }
          .width('100%')
          .alignItems(HorizontalAlign.Start)
          .padding({ top: 18, bottom: 4 })
        }
        if (this.visibleEntries().length === 0) {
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
    }
    .width('100%')
    .height('100%')
    .backgroundColor($r('app.color.timeline_background'))
  }
}
