import { PublicPost } from '../model/ThreadsReader';
import { AccountFeedPagination, AccountFeedPost, AccountFeedVariant, OfficialAccountFeedPage,
  requestOfficialAccountFeed } from '../model/OfficialThreadsReader';
import { OfficialMedia } from './OfficialMedia';
import { LengthMetrics } from '@kit.ArkUI';

const ACCOUNT_FEED_FIRST_INDEX: number = 0;
const ACCOUNT_FEED_AUTHOR_MIN_HEIGHT: number = 48;

@Component
export struct AccountFeedPane {
  onClose: () => void = () => {};
  onOpenPost: (post: PublicPost) => void = (_post: PublicPost) => {};
  onOpenAuthor: (username: string) => void = (_username: string): void => {};
  @State private variant: AccountFeedVariant = 'for_you';
  @State private posts: AccountFeedPost[] = [];
  @State private cursor: string = '';
  @State private paginationSource: string = '';
  @State private pagination: AccountFeedPagination = 'end';
  @State private busy: boolean = false;
  @State private hasResult: boolean = false;
  @State private notice: string = '';
  @State private appendNotice: string = '';
  private serial: number = 0;
  private visibleIndex: number = ACCOUNT_FEED_FIRST_INDEX;
  private readonly feedScroller: Scroller = new Scroller();

  aboutToAppear(): void { this.loadFeed(false); }

  aboutToDisappear(): void { this.serial += 1; }

  private switchVariant(next: AccountFeedVariant): void {
    if (next === this.variant) { return; }
    this.variant = next;
    this.posts = [];
    this.cursor = '';
    this.paginationSource = '';
    this.notice = '';
    this.appendNotice = '';
    this.hasResult = false;
    this.busy = false;
    this.serial += 1;
    this.loadFeed(false);
  }

  private async loadFeed(append: boolean): Promise<void> {
    if (this.busy || (append && !this.cursor)) { return; }
    const attempt = ++this.serial;
    this.busy = true;
    if (!append) {
      this.notice = '';
      this.appendNotice = '';
      this.visibleIndex = ACCOUNT_FEED_FIRST_INDEX;
      this.feedScroller.scrollToIndex(ACCOUNT_FEED_FIRST_INDEX, false, ScrollAlign.START);
    }
    const useCursor = append ? this.cursor : '';
    const useSource = append ? this.paginationSource : '';
    try {
      const page: OfficialAccountFeedPage = await requestOfficialAccountFeed(this.variant, useCursor, useSource);
      if (attempt !== this.serial) { return; }
      if (page.error) {
        if (page.pagination === 'login_required') {
          this.cursor = '';
          this.paginationSource = '';
          this.pagination = 'login_required';
        }
        if (append) { this.appendNotice = page.error; } else { this.notice = page.error; }
        return;
      }
      const combined: AccountFeedPost[] = append ? this.posts.slice() : [];
      const seen = new Set<string>(combined.map((post: AccountFeedPost) => post.id));
      for (const post of page.posts) {
        if (combined.length >= 120) { break; }
        if (!seen.has(post.id)) { seen.add(post.id); combined.push(post); }
      }
      this.posts = combined;
      this.appendNotice = '';
      if (combined.length < 120 && page.nextCursor.length > 0) {
        this.cursor = page.nextCursor;
        this.paginationSource = page.paginationSource;
      } else {
        this.cursor = '';
        this.paginationSource = '';
      }
      this.pagination = page.pagination;
      if (page.pagination === 'login_required') {
        this.cursor = '';
        this.paginationSource = '';
        const hint = '查看更多内容需要正常登录。';
        if (append) { this.appendNotice = hint; } else { this.notice = hint; }
      }
      this.hasResult = true;
    } catch (_error) {
      if (attempt === this.serial) {
        if (append) { this.appendNotice = '未能读取下一页，已加载的帖子仍在。'; }
        else { this.notice = '请求暂未完成，请重试。'; }
      }
    } finally {
      if (attempt === this.serial) { this.busy = false; }
    }
  }

  @Builder
  TopBar() {
    Flex({ wrap: FlexWrap.Wrap, alignItems: ItemAlign.Center,
      space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
      Button('返回').id('account-feed-back').buttonStyle(ButtonStyleMode.TEXTUAL)
        .fontColor($r('app.color.timeline_text_body')).constraintSize({ minHeight: 48 })
        .onClick(() => { this.onClose(); })
      Text('Threads 账号首页').fontSize('24fp').fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.timeline_text_primary'))
    }.width('100%')
  }

  @Builder
  SourceCard() {
    Column({ space: 4 }) {
      Text(this.variant === 'for_you' ? '为你 · 账号首页只读' : '关注中 · 账号首页只读')
        .fontSize('15fp').fontWeight(FontWeight.Medium).width('100%')
        .fontColor($r('app.color.timeline_text_primary'))
      Text('按账号首页匿名读取公开首屏并支持下一页；若被要求登录，将提示先正常登录，不读取私密内容。')
        .width('100%').fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
        .wordBreak(WordBreak.BREAK_WORD)
    }.id('account-feed-source').width('100%').alignItems(HorizontalAlign.Start)
      .padding(12).backgroundColor($r('app.color.timeline_surface_muted')).borderRadius(12)
  }

  @Builder
  SwitchRow() {
    Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(8), cross: LengthMetrics.vp(8) } }) {
      Button('为你').id('account-feed-for-you')
        .buttonStyle(this.variant === 'for_you' ? ButtonStyleMode.EMPHASIZED : ButtonStyleMode.TEXTUAL)
        .constraintSize({ minHeight: 48 }).onClick(() => { this.switchVariant('for_you'); })
      Button('关注中').id('account-feed-following')
        .buttonStyle(this.variant === 'following' ? ButtonStyleMode.EMPHASIZED : ButtonStyleMode.TEXTUAL)
        .constraintSize({ minHeight: 48 }).onClick(() => { this.switchVariant('following'); })
      Button('刷新').id('account-feed-refresh').buttonStyle(ButtonStyleMode.TEXTUAL)
        .constraintSize({ minHeight: 48 }).enabled(!this.busy).onClick(() => { this.loadFeed(false); })
    }.width('100%')
  }

  @Builder
  FeedRow(post: AccountFeedPost) {
    Column({ space: 8 }) {
      if (post.repostedBy) {
        Text('由 @' + post.repostedBy + ' 转发').fontSize('13fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      }
      Button('@' + post.username).id('account-feed-author-' + post.id).buttonStyle(ButtonStyleMode.TEXTUAL)
        .constraintSize({ minHeight: ACCOUNT_FEED_AUTHOR_MIN_HEIGHT }).fontSize('16fp').fontWeight(FontWeight.Bold)
        .fontColor($r('app.color.timeline_text_primary')).onClick(() => { this.onOpenAuthor(post.username); })
      if (post.timestamp.length >= 10) {
        Text(post.timestamp.slice(0, 10)).fontSize('12fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      }
      Text(post.text || '此帖没有可显示的正文。').width('100%').fontSize('16fp')
        .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_body'))
      if ((post.media?.length ?? 0) > 0) {
        OfficialMedia({ items: post.media ?? [] })
      }
      Button('查看帖子与回复').id('account-feed-open-' + post.id).buttonStyle(ButtonStyleMode.TEXTUAL)
        .constraintSize({ minHeight: 48 }).fontColor($r('app.color.timeline_text_primary'))
        .onClick(() => { this.onOpenPost(post); })
      Divider().color($r('app.color.timeline_border'))
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ top: 8, bottom: 8 })
  }

  @Builder
  Footer() {
    Column({ space: 8 }) {
      if (this.cursor || this.appendNotice) {
        if (this.appendNotice) {
          Text(this.appendNotice).id('account-feed-append').width('100%').fontSize('14fp')
            .fontColor($r('app.color.timeline_text_secondary')).accessibilityLevel('yes')
        }
        Button(this.busy ? '读取中…' : (this.appendNotice ? '重试下一页' : '加载下一页'))
          .id('account-feed-more').buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minHeight: 48 })
          .enabled(!this.busy).onClick(() => { this.loadFeed(true); })
      }
      if (this.hasResult && this.posts.length > 0 && this.pagination === 'end') {
        Text('已到当前列表底部').id('account-feed-end').width('100%').fontSize('14fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      }
    }.width('100%').alignItems(HorizontalAlign.Start)
  }

  build() {
    Column({ space: 12 }) {
      this.TopBar()
      this.SourceCard()
      this.SwitchRow()
      List({ space: 12, scroller: this.feedScroller }) {
        if (this.busy && !this.hasResult) {
          ListItem() {
            Text('正在读取账号首页…').id('account-feed-loading').fontSize('15fp')
              .fontColor($r('app.color.timeline_text_secondary'))
          }
        } else if (this.notice) {
          ListItem() {
            Column({ space: 8 }) {
              Text(this.notice).id('account-feed-error').width('100%').fontSize('15fp')
                .fontColor($r('app.color.timeline_text_body')).accessibilityLevel('yes')
              Button('重试').id('account-feed-retry').buttonStyle(ButtonStyleMode.NORMAL)
                .constraintSize({ minHeight: 48 }).enabled(!this.busy)
                .onClick(() => { this.loadFeed(false); })
            }.width('100%').alignItems(HorizontalAlign.Start)
          }
        } else if (this.hasResult && this.posts.length === 0) {
          ListItem() {
            Text('这里暂时没有可显示的帖子。').fontSize('15fp')
              .fontColor($r('app.color.timeline_text_secondary'))
          }
        }
        ForEach(this.posts, (item: AccountFeedPost) => {
          ListItem() { this.FeedRow(item) }
        }, (item: AccountFeedPost) => item.id)
        if (this.cursor || this.appendNotice || (this.hasResult && this.posts.length > 0 && this.pagination === 'end')) {
          ListItem() { this.Footer() }
        }
      }.id('account-feed-list').width('100%').layoutWeight(1).constraintSize({ maxWidth: 680 })
        .scrollBar(BarState.Auto).onScrollIndex((start: number, _end: number) => { this.visibleIndex = start; })
    }.width('100%').height('100%').padding({ left: 18, right: 18, top: 12 })
      .backgroundColor($r('app.color.timeline_surface'))
  }
}
