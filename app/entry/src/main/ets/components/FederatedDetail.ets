import { common } from '@kit.AbilityKit';
import { federatedMediaSource, isOfficialPostLink, isPublicMediaUrl, PublicDiscussion, PublicMedia, PublicPost,
  requestRelayDiscussion } from '../model/ThreadsReader';
import { requestDirectThreadsDiscussionFromNode } from '../model/ThreadsFederation';

interface FederatedAttachment {
  key: string;
  media: PublicMedia;
  relay: boolean;
  source: string;
}

@Component
struct FederatedImage {
  @Prop uri: string = '';
  @Prop relay: boolean = false;
  @Prop label: string = '';
  @Prop source: string = 'mastodon.social';
  @State private failed: boolean = false;
  @State private loaded: boolean = false;
  private mounted: boolean = false;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; }

  private imageFailed(): void { if (this.mounted) { this.failed = true; } }
  private imageCompleted(status?: number): void {
    if (this.mounted && !this.failed && status === 1) { this.loaded = true; }
  }

  build() {
    Stack() {
      if (!this.failed && isPublicMediaUrl(this.uri)) {
        Image(federatedMediaSource(this.uri, this.relay, this.source)).id(this.loaded ? 'federated-image-ready' : 'federated-image-loading')
          .width('100%').height('100%').objectFit(ImageFit.Contain)
          .accessibilityText(this.label || '帖子图片').onError(() => { this.imageFailed(); })
          .onComplete((event) => { this.imageCompleted(event?.loadingStatus); })
      } else {
        Text('图片暂时无法加载').id('federated-image-error').fontColor($r('app.color.timeline_text_secondary'))
      }
    }.width('100%').height(236).clip(true).borderRadius(12).backgroundColor($r('app.color.timeline_surface_muted'))
  }
}

@Component
export struct FederatedDetail {
  @Prop post: PublicPost = { id: '', username: '', text: '', permalink: '', timestamp: '', mediaType: '' };
  @Prop relay: boolean = false;
  @Prop source: string = 'mastodon.social';
  @StorageProp('timelineAppForeground') @Watch('foregroundChanged') private foreground: boolean = false;
  onClose: () => void = () => {};
  @State private replies: PublicPost[] = [];
  @State private loading: boolean = false;
  @State private discussionError: string = '';
  @State private mediaIndex: number = 0;
  @State private playRequested: boolean = false;
  @State private videoFailed: boolean = false;
  @State private playbackSeconds: number = 0;
  @State private linkError: boolean = false;
  private requestVersion: number = 0;
  private readonly player: VideoController = new VideoController();

  aboutToAppear(): void { this.loadDiscussion(); }
  aboutToDisappear(): void { this.requestVersion += 1; this.stopVideo(); }

  private foregroundChanged(): void { if (!this.foreground) { this.stopVideo(); } }

  private stopVideo(): void {
    if (this.playRequested) {
      try { this.player.stop(); } catch (_error) { }
      this.playRequested = false;
    }
  }

  private async loadDiscussion(): Promise<void> {
    if (this.loading) { return; }
    const current = ++this.requestVersion;
    this.loading = true;
    this.discussionError = '';
    try {
      const result: PublicDiscussion = this.relay ? await requestRelayDiscussion(this.post.id) :
        await requestDirectThreadsDiscussionFromNode(this.post.id, this.post.source ?? this.source);
      if (current === this.requestVersion) { this.replies = result.posts; this.discussionError = result.error; }
    } catch (_error) {
      if (current === this.requestVersion) { this.discussionError = '未能读取公开讨论。'; }
    } finally { if (current === this.requestVersion) { this.loading = false; } }
  }

  private async openOriginal(): Promise<void> {
    if (!isOfficialPostLink(this.post.permalink)) { return; }
    this.stopVideo();
    try {
      const context = this.getUIContext().getHostContext() as common.UIAbilityContext | undefined;
      if (context) { await context.openLink(this.post.permalink, { appLinkingOnly: false }); }
    } catch (_error) { this.linkError = true; }
  }

  private currentAttachment(): FederatedAttachment[] {
    const media = this.post.media?.[this.mediaIndex];
    if (media === undefined) { return []; }
    const key = JSON.stringify([this.post.source ?? this.source, this.post.id, String(this.mediaIndex), media.kind, media.url, media.preview,
      String(this.relay)]);
    return [{ key, media, relay: this.relay, source: this.post.source ?? this.source }];
  }

  @Builder
  MediaContent(media: PublicMedia, relay: boolean, source: string) {
    if (media.kind === 'image') {
      FederatedImage({ uri: media.url, relay, label: media.description, source })
    } else if (media.kind === 'video' || media.kind === 'gifv') {
      if (this.playRequested && !this.videoFailed && this.foreground && isPublicMediaUrl(media.url)) {
        Video({ src: federatedMediaSource(media.url, relay, source), controller: this.player }).id('federated-native-video')
          .width('100%').height(236).objectFit(ImageFit.Contain).controls(true).autoPlay(true).loop(false)
          .backgroundColor(Color.Black).onError(() => { this.videoFailed = true; this.stopVideo(); })
          .onStart(() => { if (!this.foreground) { this.stopVideo(); } })
          .onUpdate((info: PlaybackInfo) => { this.playbackSeconds = Math.floor(info.time); })
          .onFinish(() => { this.playRequested = false; })
        Text(`${this.playbackSeconds} 秒`).id('federated-video-position').fontSize('14fp')
          .fontColor($r('app.color.timeline_text_secondary'))
      } else {
        if (media.preview) {
          FederatedImage({ uri: media.preview, relay, label: media.description || '视频封面', source })
        }
        if (this.videoFailed) {
          Text('视频暂时无法播放，可重试或查看原帖。').id('federated-video-error')
            .fontColor($r('app.color.timeline_text_secondary'))
        }
        Button(this.videoFailed ? '重试播放' : '播放视频').id('federated-video-play')
          .constraintSize({ minHeight: 48 }).enabled(this.foreground)
          .onClick(() => { this.playbackSeconds = 0; this.videoFailed = false; this.playRequested = true; })
      }
    } else {
      Text('音频请从原帖打开').fontColor($r('app.color.timeline_text_secondary'))
    }
  }

  @Builder
  ReplyRow(reply: PublicPost) {
    Column({ space: 6 }) {
      Text('@' + reply.username).fontSize('16fp').fontWeight(FontWeight.Medium)
        .fontColor($r('app.color.timeline_text_primary'))
      Text(reply.text || '这条回复没有可显示的正文。').id('federated-reply-' + reply.id)
        .width('100%').wordBreak(WordBreak.BREAK_WORD).fontSize('16fp').fontColor($r('app.color.timeline_text_body'))
      Divider().color($r('app.color.timeline_border'))
    }.width('100%').alignItems(HorizontalAlign.Start).padding({ top: 4, bottom: 4 })
  }

  build() {
    Column() {
      Row({ space: 10 }) {
        Button('返回').id('federated-detail-back').buttonStyle(ButtonStyleMode.TEXTUAL)
          .constraintSize({ minHeight: 48 }).onClick(() => { this.stopVideo(); this.onClose(); })
        Text('公开帖子').layoutWeight(1).fontSize('22fp').fontWeight(FontWeight.Bold)
          .fontColor($r('app.color.timeline_text_primary'))
      }.width('100%').constraintSize({ maxWidth: 740 }).padding({ left: 16, right: 16 })
      List({ space: 12 }) {
        ListItem() {
          Column({ space: 10 }) {
            Text('@' + this.post.username).fontSize('17fp').fontWeight(FontWeight.Bold)
              .fontColor($r('app.color.timeline_text_primary'))
            if (this.post.timestamp) {
              Text(this.post.timestamp.slice(0, 10) + ' · ' + (this.post.source ?? this.source)).fontSize('13fp')
                .fontColor($r('app.color.timeline_text_secondary'))
            }
            if (this.post.text) {
              Text(this.post.text).width('100%').wordBreak(WordBreak.BREAK_WORD).fontSize('18fp')
                .fontColor($r('app.color.timeline_text_body'))
            }
            // The key changes the native subtree, not just its source or inspector ID.
            ForEach(this.currentAttachment(), (attachment: FederatedAttachment) => {
              this.MediaContent(attachment.media, attachment.relay, attachment.source)
            }, (attachment: FederatedAttachment) => attachment.key)
            if ((this.post.media?.length ?? 0) > 1) {
              Row({ space: 8 }) {
                Button('上一项').id('federated-media-prev').buttonStyle(ButtonStyleMode.TEXTUAL)
                  .constraintSize({ minHeight: 48 }).enabled(this.mediaIndex > 0)
                  .onClick(() => { this.stopVideo(); this.videoFailed = false; this.mediaIndex -= 1; })
                Text(`${this.mediaIndex + 1} / ${this.post.media?.length ?? 0}`)
                  .fontColor($r('app.color.timeline_text_secondary'))
                Button('下一项').id('federated-media-next').buttonStyle(ButtonStyleMode.TEXTUAL)
                  .constraintSize({ minHeight: 48 }).enabled(this.mediaIndex + 1 < (this.post.media?.length ?? 0))
                  .onClick(() => { this.stopVideo(); this.videoFailed = false; this.mediaIndex += 1; })
              }.width('100%')
            }
            if (this.post.permalink) {
              Button('在系统浏览器查看原帖').buttonStyle(ButtonStyleMode.TEXTUAL)
                .constraintSize({ minHeight: 48 }).onClick(() => { this.openOriginal(); })
            }
            if (this.linkError) { Text('系统暂时无法打开原帖。').fontColor($r('app.color.timeline_text_secondary')) }
            Divider().color($r('app.color.timeline_border'))
            Text('公开讨论').fontSize('20fp').fontWeight(FontWeight.Bold)
              .fontColor($r('app.color.timeline_text_primary'))
            Text('仅显示节点已收到的公开 Threads 直接回复，不代表官网全部讨论。')
              .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
            if (this.loading) {
              Text('正在读取公开讨论…').id('federated-discussion-loading').fontColor($r('app.color.timeline_text_secondary'))
            } else if (this.discussionError) {
              Text(this.discussionError).id('federated-discussion-error').fontColor($r('app.color.timeline_text_body'))
              Button('重试公开讨论').id('federated-discussion-retry').constraintSize({ minHeight: 48 })
                .onClick(() => { this.loadDiscussion(); })
            } else if (this.replies.length === 0) {
              Text('此节点没有可显示的公开回复。').id('federated-discussion-empty')
                .fontColor($r('app.color.timeline_text_secondary'))
            }
          }.width('100%').alignItems(HorizontalAlign.Start)
        }
        ForEach(this.replies, (reply: PublicPost) => { ListItem() { this.ReplyRow(reply) } }, (reply: PublicPost) => reply.id)
      }.id('federated-detail-list').width('100%').layoutWeight(1).constraintSize({ maxWidth: 740 })
        .padding({ left: 18, right: 18, bottom: 20 }).scrollBar(BarState.Auto)
    }.width('100%').height('100%').backgroundColor($r('app.color.timeline_surface'))
  }
}
