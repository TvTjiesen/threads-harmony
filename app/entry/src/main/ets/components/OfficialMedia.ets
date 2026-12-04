import { PublicMedia } from '../model/ThreadsReader';
import { isOfficialMediaUrl, officialMediaSource } from '../model/OfficialThreadsReader';

@Component
struct OfficialImageFrame {
  @Prop uri: string = '';
  @Prop label: string = '';
  @State private failed: boolean = false;
  @State private loaded: boolean = false;
  @State private previewOpen: boolean = false;
  @State private previewScale: number = 1;
  private mounted: boolean = false;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; }

  private imageFailed(): void { if (this.mounted) { this.failed = true; } }
  private imageCompleted(status?: number): void {
    if (this.mounted && !this.failed && status === 1) { this.loaded = true; }
  }

  private togglePreviewZoom(): void { this.previewScale = this.previewScale > 1 ? 1 : 2.2; }

  @Builder
  FullscreenPreview() {
    Stack() {
      Image(officialMediaSource(this.uri)).width('100%').height('100%').objectFit(ImageFit.Contain)
        .scale({ x: this.previewScale, y: this.previewScale }).accessibilityText(this.label || '全屏图片预览')
        .gesture(PinchGesture().onActionUpdate((event: GestureEvent) => { this.previewScale = Math.min(3, Math.max(1, event.scale)); }))
        .gesture(TapGesture({ count: 2 }).onAction(() => this.togglePreviewZoom()))
      Button('关闭').id('official-preview-close').width(48).height(48).position({ x: '88%', y: 32 })
        .accessibilityText('关闭全屏图片预览').onClick(() => { this.previewOpen = false; this.previewScale = 1; })
      Text('1 / 1').id('official-preview-page').position({ x: '50%', y: '92%' }).fontSize('14fp').fontColor(Color.White)
    }.width('100%').height('100%').backgroundColor(Color.Black)
  }

  build() {
    Stack() {
      if (!this.failed && isOfficialMediaUrl(this.uri)) {
        Image(officialMediaSource(this.uri)).id(this.loaded ? 'official-image-ready' : 'official-image-loading')
          .width('100%').height('100%').objectFit(ImageFit.Contain)
          .accessibilityText(this.label || '官方公开帖子图片')
          .onError(() => { this.imageFailed(); })
          .onComplete((event) => { this.imageCompleted(event?.loadingStatus); })
          .onClick(() => { this.previewOpen = true; this.previewScale = 1; })
          .bindContentCover(this.previewOpen, this.FullscreenPreview())
      } else {
        Text('图片暂时无法加载').id('official-image-error').fontColor($r('app.color.timeline_text_secondary'))
      }
    }.width('100%').height(236).clip(true).borderRadius(12).backgroundColor($r('app.color.timeline_surface_muted'))
  }
}

@Component
export struct OfficialMedia {
  @Prop @Watch('itemsChanged') items: PublicMedia[] = [];
  @StorageProp('timelineAppForeground') @Watch('foregroundChanged') private foreground: boolean = false;
  @State private activeIndex: number = 0;
  @State private playRequested: boolean = false;
  @State private videoFailed: boolean = false;
  @State private playbackSeconds: number = 0;
  private readonly player: VideoController = new VideoController();

  aboutToDisappear(): void { this.stopVideo(); }

  private itemsChanged(): void {
    this.stopVideo();
    this.activeIndex = 0;
    this.videoFailed = false;
    this.playbackSeconds = 0;
  }

  private foregroundChanged(): void {
    if (!this.foreground) { this.stopVideo(); }
  }

  private stopVideo(): void {
    if (this.playRequested) {
      try { this.player.stop(); } catch (_error) { }
      this.playRequested = false;
    }
  }

  private step(delta: number): void {
    if (this.items.length <= 1) { return; }
    const next = this.activeIndex + delta;
    if (next < 0 || next >= this.items.length) { return; }
    this.stopVideo();
    this.videoFailed = false;
    this.playbackSeconds = 0;
    this.activeIndex = next;
  }

  private current(): PublicMedia[] {
    const item = this.items[this.activeIndex];
    return item !== undefined ? [item] : [];
  }

  build() {
    if (this.items.length > 0) {
      Column({ space: 8 }) {
        ForEach(this.current(), (media: PublicMedia) => {
          if (media.kind === 'image') {
            OfficialImageFrame({ uri: media.url, label: media.description })
          } else if (media.kind === 'video') {
            if (this.playRequested && !this.videoFailed && this.foreground && isOfficialMediaUrl(media.url)) {
              Video({ src: officialMediaSource(media.url), controller: this.player }).id('official-native-video')
                .width('100%').height(236).objectFit(ImageFit.Contain).controls(true).autoPlay(true).loop(false)
                .backgroundColor(Color.Black).onError(() => { this.videoFailed = true; this.stopVideo(); })
                .onStart(() => { if (!this.foreground) { this.stopVideo(); } })
                .onUpdate((info: PlaybackInfo) => { this.playbackSeconds = Math.floor(info.time); })
                .onFinish(() => { this.playRequested = false; })
              Text(`${this.playbackSeconds} 秒`).id('official-video-position').fontSize('14fp')
                .fontColor($r('app.color.timeline_text_secondary'))
            } else {
              if (media.preview) {
                OfficialImageFrame({ uri: media.preview, label: media.description || '视频封面' })
              }
              if (this.videoFailed) {
                Text('视频暂时无法播放，可重试。').id('official-video-error')
                  .fontColor($r('app.color.timeline_text_secondary'))
              }
              Button(this.videoFailed ? '重试播放' : '播放视频').id('official-video-play')
                .constraintSize({ minHeight: 48 }).enabled(this.foreground)
                .onClick(() => { this.playbackSeconds = 0; this.videoFailed = false; this.playRequested = true; })
            }
          }
        }, (media: PublicMedia) => `${this.activeIndex}:${media.kind}:${media.url}`)
        if (this.items.length > 1) {
          Row({ space: 8 }) {
            Button('上一项').id('official-media-prev').buttonStyle(ButtonStyleMode.TEXTUAL)
              .constraintSize({ minHeight: 48 }).enabled(this.activeIndex > 0)
              .onClick(() => { this.step(-1); })
            Text(`${this.activeIndex + 1} / ${this.items.length}`).id('official-media-counter')
              .fontSize('14fp').fontColor($r('app.color.timeline_text_secondary'))
            Button('下一项').id('official-media-next').buttonStyle(ButtonStyleMode.TEXTUAL)
              .constraintSize({ minHeight: 48 }).enabled(this.activeIndex + 1 < this.items.length)
              .onClick(() => { this.step(1); })
          }.width('100%').alignItems(VerticalAlign.Center)
        }
      }.id('official-media-gallery').width('100%').alignItems(HorizontalAlign.Start)
    }
  }
}
