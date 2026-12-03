import { MotionStyle, ThemeAccent, accentColorResource, onAccentColorResource } from '../model/AppearanceConfig';
import { PublicDiscussion, PublicPost } from '../model/ThreadsReader';
import { OfficialPagination, OfficialPostPage, requestOfficialPost } from '../model/OfficialThreadsReader';
import { requestDirectThreadsDiscussionFromNode } from '../model/ThreadsFederation';
import { LiveThreadsCard } from './LiveThreadsCard';

const OFFICIAL_DETAIL_SKELETON_IDS: number[] = [1, 2, 3];

@Component
export struct OfficialThreadDetail {
  @Prop post: PublicPost = { id: '', username: '', text: '', permalink: '', timestamp: '', mediaType: '' };
  @Prop themeAccent: ThemeAccent = 'ink';
  @Prop motionStyle: MotionStyle = 'fluid';
  @Prop likedKeys: string[] = [];
  @Prop savedKeys: string[] = [];
  onClose: () => void = (): void => {};
  onOpenAuthor: (username: string) => void = (_username: string): void => {};
  onToggleLike: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onToggleSave: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onShare: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onOpenWeb: () => void = (): void => {};
  @State private replies: PublicPost[] = [];
  @State private loading: boolean = false;
  @State private errorNotice: string = '';
  @State private pagination: OfficialPagination = 'unverified';
  private requestVersion: number = 0;

  aboutToAppear(): void { this.loadDiscussion(); }

  aboutToDisappear(): void { this.requestVersion += 1; }

  private async loadDiscussion(): Promise<void> {
    const current: number = ++this.requestVersion;
    this.loading = true;
    this.errorNotice = '';
    this.replies = [];
    this.pagination = 'unverified';
    try {
      if (this.post.source === 'threads-public-web' || this.post.source === 'threads-account-web') {
        const match: RegExpExecArray | null = /\/post\/([A-Za-z0-9_-]{1,100})/.exec(this.post.permalink);
        if (match === null) {
          if (current === this.requestVersion) { this.errorNotice = '无法从帖子链接中读取编号。'; }
          return;
        }
        const page: OfficialPostPage = await requestOfficialPost(this.post.username, match[1]);
        if (current === this.requestVersion) {
          this.replies = page.replies;
          this.pagination = page.pagination;
          this.errorNotice = page.error;
        }
      } else {
        const discussion: PublicDiscussion = await requestDirectThreadsDiscussionFromNode(
          this.post.id, this.post.source ?? 'mastodon.social');
        if (current === this.requestVersion) {
          this.replies = discussion.posts;
          this.errorNotice = discussion.error;
        }
      }
    } catch (_error) {
      if (current === this.requestVersion) { this.errorNotice = '暂时无法读取这条帖子的回复。'; }
    } finally {
      if (current === this.requestVersion) { this.loading = false; }
    }
  }

  @Builder
  DetailSkeleton() {
    Row({ space: 12 }) {
      Circle().width(40).height(40).fill($r('app.color.timeline_surface_muted'))
      Column({ space: 8 }) {
        Row({ space: 8 }) {
          Column().width(110).height(12).borderRadius(6).backgroundColor($r('app.color.timeline_surface_muted'))
          Column().width(42).height(12).borderRadius(6).backgroundColor($r('app.color.timeline_surface_muted'))
        }.width('100%')
        Column().width('100%').height(14).borderRadius(7).backgroundColor($r('app.color.timeline_surface_muted'))
        Column().width('72%').height(14).borderRadius(7).backgroundColor($r('app.color.timeline_surface_muted'))
      }.layoutWeight(1).alignItems(HorizontalAlign.Start)
    }.width('100%').padding({ top: 10, bottom: 10 })
  }

  @Builder
  DiscussionNotice() {
    Column({ space: 10 }) {
      Text(this.errorNotice || '此内容需要正常登录后才能继续查看。')
        .id('live-detail-error').width('100%').fontSize('14fp')
        .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_body'))
      Row({ space: 8 }) {
        Button('重试').id('official-detail-retry').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).enabled(!this.loading)
          .onClick((): void => { this.loadDiscussion(); })
        Button('登录 Threads').id('official-detail-login').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).backgroundColor(accentColorResource(this.themeAccent))
          .fontColor(onAccentColorResource(this.themeAccent)).onClick((): void => { this.onOpenWeb(); })
      }.width('100%').alignItems(VerticalAlign.Center)
    }.width('100%').alignItems(HorizontalAlign.Start).padding(14)
      .backgroundColor($r('app.color.timeline_surface_muted')).borderRadius(16)
  }

  build() {
    Column() {
      Row({ space: 8 }) {
        Button() {
          SymbolGlyph($r('sys.symbol.chevron_left')).fontSize('20vp')
            .fontColor([$r('app.color.timeline_text_primary')])
        }.id('live-detail-back').constraintSize({ minWidth: 48, minHeight: 48 })
          .buttonStyle(ButtonStyleMode.TEXTUAL).accessibilityText('返回')
          .onClick((): void => { this.onClose(); })
        Text('串文').layoutWeight(1).fontSize('20fp').fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.timeline_text_primary'))
        Button() {
          SymbolGlyph($r('sys.symbol.arrow_clockwise')).fontSize('18vp')
            .fontColor([$r('app.color.timeline_text_secondary')])
        }.id('official-detail-refresh').constraintSize({ minWidth: 48, minHeight: 48 })
          .buttonStyle(ButtonStyleMode.TEXTUAL).accessibilityText('刷新回复')
          .enabled(!this.loading).onClick((): void => { this.loadDiscussion(); })
        Button('网页').id('official-detail-web').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).fontColor(accentColorResource(this.themeAccent))
          .onClick((): void => { this.onOpenWeb(); })
      }.width('100%').padding({ left: 12, right: 12 })
      Divider().strokeWidth(0.5).color($r('app.color.timeline_border'))
      List({ space: 8 }) {
        ListItem() {
          LiveThreadsCard({ post: this.post, themeAccent: this.themeAccent, motionStyle: this.motionStyle,
            liked: this.likedKeys.includes(this.post.id), saved: this.savedKeys.includes(this.post.id),
            showThreadRail: this.replies.length > 0, inDetail: true,
            onOpenAuthor: this.onOpenAuthor, onToggleLike: this.onToggleLike,
            onToggleSave: this.onToggleSave, onShare: this.onShare })
        }
        ListItem() {
          Column({ space: 8 }) {
            Text('回复 · ' + this.replies.length).id('official-detail-replies-heading')
              .width('100%').fontSize('18fp').fontWeight(FontWeight.Bold)
              .fontColor($r('app.color.timeline_text_primary'))
            if (this.loading) {
              ForEach(OFFICIAL_DETAIL_SKELETON_IDS, (item: number): void => {
                this.DetailSkeleton()
              }, (item: number): string => 'detail-skeleton-' + item)
            } else if (this.errorNotice || this.pagination === 'login_required') {
              this.DiscussionNotice()
            } else if (this.replies.length === 0) {
              Text('暂时没有可显示的回复。').id('official-detail-empty')
                .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
            }
          }.width('100%').alignItems(HorizontalAlign.Start).padding({ top: 10, bottom: 6 })
        }
        ForEach(this.replies, (item: PublicPost): void => {
          ListItem() {
            LiveThreadsCard({ post: item, themeAccent: this.themeAccent, motionStyle: this.motionStyle,
              liked: this.likedKeys.includes(item.id), saved: this.savedKeys.includes(item.id),
              inDetail: true, onOpenAuthor: this.onOpenAuthor, onToggleLike: this.onToggleLike,
              onToggleSave: this.onToggleSave, onShare: this.onShare })
          }
        }, (item: PublicPost): string => item.id + ':' + item.permalink)
      }.id('live-detail-list').width('100%').layoutWeight(1)
        .padding({ left: 16, right: 16, bottom: 20 }).scrollBar(BarState.Auto)
    }.width('100%').height('100%').backgroundColor($r('app.color.timeline_surface'))
  }
}
