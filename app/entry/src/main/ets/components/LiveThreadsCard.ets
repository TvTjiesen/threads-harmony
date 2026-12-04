import { MotionStyle, ThemeAccent, accentColorResource, motionPresetOf, onAccentColorResource } from '../model/AppearanceConfig';
import { PublicPost, federatedMediaSource } from '../model/ThreadsReader';
import { OfficialMedia } from './OfficialMedia';

const LIVE_VERIFIED_HANDLES: string[] = ['threads', 'mosseri', 'zuck'];

export function formatThreadsRelativeTime(iso: string): string {
  const timestamp: number = Date.parse(iso);
  if (!Number.isFinite(timestamp)) { return ''; }
  const elapsed: number = Math.max(0, Date.now() - timestamp);
  const minutes: number = Math.floor(elapsed / 60000);
  if (minutes < 1) { return '刚刚'; }
  if (minutes < 60) { return `${minutes}分钟前`; }
  const hours: number = Math.floor(minutes / 60);
  if (hours < 24) { return `${hours}小时前`; }
  const days: number = Math.floor(hours / 24);
  if (days < 7) { return `${days}天前`; }
  return iso.length >= 10 ? iso.slice(0, 10) : '';
}

export function isVerifiedThreadsHandle(username: string): boolean {
  return LIVE_VERIFIED_HANDLES.includes(username.trim().replace(/^@/, '').toLowerCase());
}

export function avatarAccentForHandle(username: string): Resource {
  let hash: number = 0;
  for (let index: number = 0; index < username.length; index += 1) {
    hash = (hash * 31 + username.charCodeAt(index)) % 4;
  }
  if (hash === 1) { return $r('app.color.theme_accent_teal'); }
  if (hash === 2) { return $r('app.color.theme_accent_crimson'); }
  if (hash === 3) { return $r('app.color.theme_accent_slate'); }
  return $r('app.color.theme_accent_ink');
}

function liveSourceLabel(source: string): string {
  if (source === 'threads-account-web') { return '账号'; }
  if (source === 'threads-public-web') { return '官方'; }
  return '公开';
}

@Component
export struct LiveThreadsCard {
  @Prop post: PublicPost = { id: '', username: '', text: '', permalink: '', timestamp: '', mediaType: '' };
  @Prop themeAccent: ThemeAccent = 'ink';
  @Prop motionStyle: MotionStyle = 'fluid';
  @Prop liked: boolean = false;
  @Prop saved: boolean = false;
  @Prop showThreadRail: boolean = false;
  @Prop inDetail: boolean = false;
  @Prop likeTrigger: number = -1;
  @Prop reposted: boolean = false;
  onOpenPost: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onOpenAuthor: (username: string) => void = (_username: string): void => {};
  onToggleLike: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onToggleSave: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onShare: (post: PublicPost) => void = (_post: PublicPost): void => {};
  onToggleRepost: () => void = (): void => {};
  onQuote: () => void = (): void => {};

  private effectiveLikeCount(): number {
    const base: number = this.post.likeCount ?? 0;
    const initiallyLiked: boolean = this.post.hasLiked === true;
    const delta: number = this.liked === initiallyLiked ? 0 : (this.liked ? 1 : -1);
    return Math.max(0, base + delta);
  }

  private verifiedAuthor(): boolean {
    return this.post.isVerified === true || isVerifiedThreadsHandle(this.post.username);
  }

  @Builder
  Avatar() {
    Button({ type: ButtonType.Circle }) {
      Stack({ alignContent: Alignment.BottomEnd }) {
        Stack() {
          Circle().width(40).height(40).fill(avatarAccentForHandle(this.post.username))
          Text(this.post.username.slice(0, 1).toUpperCase() || '@')
            .width(40).height(40).fontSize('17fp').fontWeight(FontWeight.Bold)
            .fontColor($r('app.color.timeline_on_avatar')).textAlign(TextAlign.Center)
            .accessibilityLevel('no')
        }.width(40).height(40)
        if (this.verifiedAuthor()) {
          Stack() {
            Circle().width(16).height(16).fill(accentColorResource(this.themeAccent))
            Text('✓').width(16).height(16).fontSize('10fp').fontWeight(FontWeight.Bold)
              .fontColor(onAccentColorResource(this.themeAccent)).textAlign(TextAlign.Center)
          }.width(16).height(16).borderRadius(8).clip(true)
            .border({ width: 1.5, color: $r('app.color.timeline_surface') })
        }
      }.width(40).height(40)
    }.id('live-card-avatar-' + this.post.id).width(48).height(48)
      .buttonStyle(ButtonStyleMode.TEXTUAL).padding(0)
      .accessibilityText('打开 @' + this.post.username + ' 的主页')
      .onClick((): void => { this.onOpenAuthor(this.post.username); })
  }

  @Builder
  LikeAction() {
    Button() {
      Row({ space: 4 }) {
        if (motionPresetOf(this.motionStyle).bounceEnabled && this.likeTrigger >= 0) {
          SymbolGlyph(this.liked ? $r('sys.symbol.heart_fill') : $r('sys.symbol.heart'))
            .fontSize('19vp').fontColor([this.liked ? $r('app.color.timeline_like') : $r('app.color.timeline_text_secondary')])
            .symbolEffect(new BounceSymbolEffect(EffectScope.WHOLE), this.likeTrigger)
        } else {
          SymbolGlyph(this.liked ? $r('sys.symbol.heart_fill') : $r('sys.symbol.heart'))
            .fontSize('19vp').fontColor([this.liked ? $r('app.color.timeline_like') : $r('app.color.timeline_text_secondary')])
        }
        if (this.effectiveLikeCount() > 0) {
          Text(String(this.effectiveLikeCount())).fontSize('12fp')
            .fontColor(this.liked ? $r('app.color.timeline_like') : $r('app.color.timeline_text_secondary'))
        }
      }.alignItems(VerticalAlign.Center)
    }.id('live-card-like-' + this.post.id).constraintSize({ minWidth: 44, minHeight: 44 })
      .buttonStyle(ButtonStyleMode.TEXTUAL).padding({ left: 4, right: 8 })
      .accessibilityText(this.liked ? '取消点赞' : '点赞').accessibilitySelected(this.liked)
      .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
      .onClick((): void => { this.onToggleLike(this.post); })
  }

  @Builder
  RepostAction() {
    Button() {
      SymbolGlyph($r('sys.symbol.arrow_clockwise')).fontSize('19vp')
        .fontColor([this.reposted ? accentColorResource(this.themeAccent) : $r('app.color.timeline_text_secondary')])
    }.id('live-card-repost-' + this.post.id).constraintSize({ minWidth: 44, minHeight: 44 })
      .buttonStyle(ButtonStyleMode.TEXTUAL).padding({ left: 4, right: 4 })
      .accessibilityText(this.reposted ? '取消转发' : '转发')
      .accessibilitySelected(this.reposted)
      .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
      .onClick((): void => { this.onToggleRepost(); })
  }

  @Builder
  QuoteAction() {
    Button('引用').id('live-card-quote-' + this.post.id)
      .buttonStyle(ButtonStyleMode.TEXTUAL).constraintSize({ minWidth: 44, minHeight: 44 })
      .fontSize('12fp').fontColor($r('app.color.timeline_text_secondary'))
      .accessibilityText('引用这条串文')
      .onClick((): void => { this.onQuote(); })
  }

  @Builder
  Actions() {
    Row({ space: 4 }) {
      this.LikeAction()
      if (!this.inDetail) {
        Button() {
          Row({ space: 4 }) {
            SymbolGlyph($r('sys.symbol.message')).fontSize('19vp')
              .fontColor([$r('app.color.timeline_text_secondary')])
            if ((this.post.replyCount ?? 0) > 0) {
              Text(String(this.post.replyCount ?? 0)).fontSize('12fp')
                .fontColor($r('app.color.timeline_text_secondary'))
            }
          }.alignItems(VerticalAlign.Center)
        }.id('live-card-reply-' + this.post.id).constraintSize({ minWidth: 44, minHeight: 44 })
          .buttonStyle(ButtonStyleMode.TEXTUAL).padding({ left: 4, right: 8 }).accessibilityText('查看帖子与回复')
          .onClick((): void => { this.onOpenPost(this.post); })
      }
      this.RepostAction()
      this.QuoteAction()
      Button() {
        SymbolGlyph(this.saved ? $r('sys.symbol.bookmark_fill') : $r('sys.symbol.bookmark'))
          .fontSize('19vp').fontColor([this.saved ? accentColorResource(this.themeAccent) : $r('app.color.timeline_text_secondary')])
      }.id('live-card-save-' + this.post.id).constraintSize({ minWidth: 44, minHeight: 44 })
        .buttonStyle(ButtonStyleMode.TEXTUAL).padding(0).accessibilityText(this.saved ? '取消收藏' : '收藏')
        .accessibilitySelected(this.saved)
        .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.EaseOut })
        .onClick((): void => { this.onToggleSave(this.post); })
      Blank().layoutWeight(1)
      Button('分享').id('live-card-share-' + this.post.id).buttonStyle(ButtonStyleMode.TEXTUAL)
        .constraintSize({ minHeight: 44 }).fontSize('13fp')
        .fontColor($r('app.color.timeline_text_secondary'))
        .onClick((): void => { this.onShare(this.post); })
    }.width('100%').alignItems(VerticalAlign.Center)
  }

  build() {
    Column({ space: 8 }) {
      if (this.post.repostedBy) {
        Text('↻ @' + this.post.repostedBy + ' 转发了').id('live-card-repost-note-' + this.post.id)
          .padding({ left: 52 }).width('100%').fontSize('13fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      }
      Row({ space: 12 }) {
        Column() {
          this.Avatar()
          if (this.showThreadRail) {
            Column().width(2).height(44).borderRadius(1)
              .backgroundColor($r('app.color.timeline_border')).margin({ top: 6 })
          }
        }.width(48).alignItems(HorizontalAlign.Center)
        Column({ space: 6 }) {
          Row({ space: 6 }) {
            Button('@' + this.post.username).id('live-card-author-' + this.post.id)
              .buttonStyle(ButtonStyleMode.TEXTUAL).padding(0).constraintSize({ minHeight: 48 })
              .fontSize('15fp').fontWeight(FontWeight.Bold)
              .fontColor($r('app.color.timeline_text_primary'))
              .accessibilityText('打开 @' + this.post.username + ' 的主页')
              .onClick((): void => { this.onOpenAuthor(this.post.username); })
            Text(liveSourceLabel(this.post.source ?? '')).id('live-card-source-' + this.post.id)
              .fontSize('11fp').fontColor($r('app.color.timeline_text_secondary'))
              .padding({ left: 7, right: 7, top: 3, bottom: 3 })
              .backgroundColor($r('app.color.timeline_surface_muted')).borderRadius(8)
            Blank().layoutWeight(1)
            Text(formatThreadsRelativeTime(this.post.timestamp)).id('live-card-time-' + this.post.id)
              .fontSize('12fp').fontColor($r('app.color.timeline_text_secondary'))
          }.width('100%').alignItems(VerticalAlign.Center)
          if (!this.inDetail) {
            Text(this.post.text).id('live-card-body-' + this.post.id).width('100%')
              .constraintSize({ minHeight: 48 }).fontSize('16fp').lineHeight(24)
              .wordBreak(WordBreak.BREAK_WORD).fontColor($r('app.color.timeline_text_body'))
              .onClick((): void => { this.onOpenPost(this.post); })
          } else {
            Text(this.post.text).id('live-card-body-' + this.post.id).width('100%')
              .fontSize('16fp').lineHeight(24).wordBreak(WordBreak.BREAK_WORD)
              .fontColor($r('app.color.timeline_text_body')).copyOption(CopyOptions.InApp)
          }
          if ((this.post.media?.length ?? 0) > 0) {
            if (this.post.source === 'threads-public-web' || this.post.source === 'threads-account-web') {
              OfficialMedia({ items: this.post.media ?? [], motionStyle: this.motionStyle })
            } else {
              Image(federatedMediaSource(this.post.media?.[0]?.preview || this.post.media?.[0]?.url || '', false,
                this.post.source ?? 'mastodon.social'))
                .id('live-card-media-' + this.post.id).width('100%').height(220)
                .objectFit(ImageFit.Cover).clip(true).borderRadius(14)
                .backgroundColor($r('app.color.timeline_surface_muted'))
                .accessibilityText(this.post.media?.[0]?.description || '帖子图片')
            }
          }
          this.Actions()
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
      }.width('100%').alignItems(VerticalAlign.Top)
      Divider().strokeWidth(0.5).color($r('app.color.timeline_border')).margin({ top: 10 })
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ top: 10, bottom: 2 })
  }
}
