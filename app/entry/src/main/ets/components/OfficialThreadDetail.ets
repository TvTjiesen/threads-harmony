import { MotionStyle, ThemeAccent, accentColorResource, onAccentColorResource } from '../model/AppearanceConfig';
import { PublicDiscussion, PublicPost } from '../model/ThreadsReader';
import { OfficialPagination, OfficialPostPage, requestOfficialPost } from '../model/OfficialThreadsReader';
import { fetchNativeThreadDetail, mutateNativePublishTextPost, NativeWriteResult } from '../model/ThreadsNativeClient';
import { SESSION_LOGGED_IN_KEY, SESSION_USERNAME_KEY } from '../model/ThreadsSessionManager';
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
  @State private replyText: string = '';
  @State private replySending: boolean = false;
  @State private replyNotice: string = '';
  @StorageProp(SESSION_LOGGED_IN_KEY) private sessionLoggedIn: boolean = false;
  @StorageProp(SESSION_USERNAME_KEY) private sessionUsername: string = '';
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
      if (this.sessionLoggedIn && this.post.id) {
        const nativeDetail: OfficialPostPage = await fetchNativeThreadDetail(this.post.id);
        if (current === this.requestVersion && !nativeDetail.error) {
          this.replies = nativeDetail.replies;
          this.pagination = nativeDetail.pagination;
          this.errorNotice = '';
          return;
        }
      }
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

  private async sendReply(): Promise<void> {
    if (this.replySending) { return; }
    if (!this.sessionLoggedIn) {
      this.onOpenWeb();
      return;
    }
    const text: string = this.replyText.trim();
    if (text.length === 0) { return; }
    this.replySending = true;
    this.replyNotice = '';
    try {
      const res: NativeWriteResult = await mutateNativePublishTextPost(text, this.post.id);
      if (res.ok) {
        const created: PublicPost = {
          id: res.id || `reply-${Date.now()}`,
          username: this.sessionUsername || 'me',
          text: text,
          permalink: this.post.permalink,
          timestamp: new Date().toISOString(),
          mediaType: 'TEXT_POST',
          source: 'threads-account-web'
        };
        this.replies = [created, ...this.replies];
        this.replyText = '';
        this.replyNotice = '回复已同步发布到 Threads。';
      } else {
        this.replyNotice = res.error;
      }
    } catch (_error) {
      this.replyNotice = '回复发送失败，正文仍已保留。';
    } finally {
      this.replySending = false;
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
        .padding({ left: 16, right: 16, bottom: 12 }).scrollBar(BarState.Auto)
      Divider().strokeWidth(0.5).color($r('app.color.timeline_border'))
      Column({ space: 6 }) {
        if (this.replyNotice.length > 0) {
          Text(this.replyNotice).id('live-detail-reply-notice').width('100%').fontSize('12fp')
            .fontColor($r('app.color.timeline_text_secondary'))
        }
        Row({ space: 8 }) {
          TextInput({ text: this.replyText,
            placeholder: this.sessionLoggedIn ? `回复 @${this.post.username}…` : '登录 Threads 后即可直接回复' })
            .id('live-detail-reply-input').layoutWeight(1).constraintSize({ minHeight: 44 }).maxLength(500)
            .fontSize('15fp').backgroundColor($r('app.color.timeline_surface_muted'))
            .fontColor($r('app.color.timeline_text_primary'))
            .placeholderColor($r('app.color.timeline_text_secondary')).borderRadius(22)
            .padding({ left: 14, right: 14 }).enabled(!this.replySending)
            .onChange((value: string): void => { this.replyText = value; })
          Button(this.replySending ? '发送中' : (this.sessionLoggedIn ? '回复' : '登录'))
            .id('live-detail-reply-send').buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 44 })
            .padding({ left: 14, right: 14 }).backgroundColor(accentColorResource(this.themeAccent))
            .fontColor(onAccentColorResource(this.themeAccent))
            .enabled(!this.replySending && (!this.sessionLoggedIn || this.replyText.trim().length > 0))
            .onClick((): void => { this.sendReply(); })
        }.width('100%').alignItems(VerticalAlign.Center)
      }.width('100%').padding({ left: 16, right: 16, top: 8, bottom: 14 })
        .backgroundColor($r('app.color.timeline_surface'))
    }.width('100%').height('100%').backgroundColor($r('app.color.timeline_surface'))
  }
}
