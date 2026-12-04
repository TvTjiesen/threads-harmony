import { pasteboard } from '@kit.BasicServicesKit';
import { systemShare } from '@kit.ShareKit';
import { common } from '@kit.AbilityKit';
import { fileIo, fileUri } from '@kit.CoreFileKit';
import { http } from '@kit.NetworkKit';
import { MotionStyle, motionPresetOf } from '../model/AppearanceConfig';
import { PublicMedia } from '../model/ThreadsReader';
import { isOfficialMediaUrl, officialMediaSource } from '../model/OfficialThreadsReader';

@Component
struct OfficialImageFrame {
  @Prop uri: string = '';
  @Prop label: string = '';
  @Prop motionStyle: MotionStyle = 'fluid';
  @State private failed: boolean = false;
  @State private loaded: boolean = false;
  @State private previewOpen: boolean = false;
  @State private previewScale: number = 1;
  @State private mediaHint: string = '';
  @State private shareBusy: boolean = false;
  @State private pressedControl: string = '';
  private mounted: boolean = false;

  aboutToAppear(): void { this.mounted = true; }
  aboutToDisappear(): void { this.mounted = false; }

  private imageFailed(): void { if (this.mounted) { this.failed = true; } }
  private imageCompleted(status?: number): void {
    if (this.mounted && !this.failed && status === 1) { this.loaded = true; }
  }

  private togglePreviewZoom(): void { this.previewScale = this.previewScale > 1 ? 1 : 2.2; }

  private previewTransition(): TransitionEffect {
    return TransitionEffect.opacity(0).combine(TransitionEffect.scale({ x: 0.98, y: 0.98 }))
      .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.Friction });
  }

  private controlTouch(control: string, event: TouchEvent): void {
    if (event.type === TouchType.Down) { this.pressedControl = control; }
    if (event.type === TouchType.Up || event.type === TouchType.Cancel) { this.pressedControl = ''; }
  }

  private async copyOriginalLink(sharedFallback: boolean = false): Promise<void> {
    try {
      if (!isOfficialMediaUrl(this.uri)) { throw new Error('Invalid official image URL'); }
      await pasteboard.getSystemPasteboard().setData(pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, this.uri));
      if (this.mounted) { this.mediaHint = sharedFallback ? '系统分享不可用，已复制原图链接' : '已复制原图链接'; }
    } catch (_error) {
      if (this.mounted) { this.mediaHint = '无法复制原图链接，请重试'; }
    }
  }

  private async shareOriginalImage(): Promise<void> {
    if (this.shareBusy) { return; }
    this.shareBusy = true;
    let request: http.HttpRequest | undefined = undefined;
    try {
      request = http.createHttp();
      if (!isOfficialMediaUrl(this.uri)) { throw new Error('Invalid official image URL'); }
      const context: common.UIAbilityContext = this.getUIContext().getHostContext() as common.UIAbilityContext;
      if (!context) { throw new Error('No ability context'); }
      const response: http.HttpResponse = await request.request(officialMediaSource(this.uri), {
        method: http.RequestMethod.GET, expectDataType: http.HttpDataType.ARRAY_BUFFER,
        connectTimeout: 10000, readTimeout: 20000, usingCache: false
      });
      if (response.responseCode !== 200 || !(response.result instanceof ArrayBuffer) ||
        response.result.byteLength === 0 || response.result.byteLength > 20 * 1024 * 1024) {
        throw new Error('Image download failed');
      }
      const bytes: Uint8Array = new Uint8Array(response.result);
      let extension: string = '';
      let utd: string = '';
      if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        extension = 'jpg'; utd = 'general.jpeg';
      } else if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        extension = 'png'; utd = 'general.png';
      } else if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
        extension = 'webp'; utd = 'general.webp';
      } else { throw new Error('Unsupported image format'); }
      // Keep the cache file after sharing: receiving apps may read its URI asynchronously.
      const path: string = `${context.cacheDir}/official-share-${Date.now()}.${extension}`;
      const file: fileIo.File = await fileIo.open(path, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY);
      try {
        if (await fileIo.write(file.fd, response.result) !== response.result.byteLength) {
          throw new Error('Incomplete image file');
        }
      } finally { await fileIo.close(file); }
      if (!this.mounted) { return; }
      const data: systemShare.SharedData = new systemShare.SharedData({
        utd: utd, uri: fileUri.getUriFromPath(path), title: this.label || '官方公开帖子图片'
      });
      await new systemShare.ShareController(data).show(context, { anchor: 'official-media-share' });
      if (this.mounted) { this.mediaHint = '已打开系统分享，可选择保存图片'; }
    } catch (_error) {
      await this.copyOriginalLink(true);
    } finally {
      try { request?.destroy(); } catch (_error) { }
      this.shareBusy = false;
    }
  }

  @Builder
  FullscreenPreview() {
    Stack() {
      Image(officialMediaSource(this.uri)).width('100%').height('100%').objectFit(ImageFit.Contain)
        .scale({ x: this.previewScale, y: this.previewScale })
        .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.Friction })
        .accessibilityText(this.label || '全屏图片预览')
        .gesture(PinchGesture().onActionUpdate((event: GestureEvent): void => { this.previewScale = Math.min(3, Math.max(1, event.scale)); }))
        .gesture(TapGesture({ count: 2 }).onAction((): void => { this.togglePreviewZoom(); }))
      Button({ type: ButtonType.Circle }) {
        SymbolGlyph($r('sys.symbol.xmark')).fontSize('18vp').fontColor([Color.White])
      }.id('official-preview-close').width(48).height(48).align(Alignment.TopEnd)
        .margin({ top: 32, right: 16 }).buttonStyle(ButtonStyleMode.TEXTUAL)
        .backgroundColor('#B31C1C1E').border({ width: 1, color: '#33FFFFFF' }).stateEffect(true)
        .scale({ x: this.pressedControl === 'close' ? 0.94 : 1, y: this.pressedControl === 'close' ? 0.94 : 1 })
        .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.Friction })
        .onTouch((event: TouchEvent): void => { this.controlTouch('close', event); })
        .accessibilityText('关闭全屏图片预览').onClick((): void => { this.previewOpen = false; })
      Column({ space: 8 }) {
        Text('1 / 1').id('official-preview-page').fontSize('12fp').fontWeight(FontWeight.Medium)
          .fontColor('#CCFFFFFF').padding({ bottom: 4 })
        Row({ space: 12 }) {
          Button('复制原图链接').id('official-media-copy').constraintSize({ minHeight: 48 })
            .layoutWeight(1).buttonStyle(ButtonStyleMode.TEXTUAL).fontSize('14fp').fontWeight(FontWeight.Medium)
            .fontColor(Color.White).backgroundColor('#26FFFFFF').borderRadius(24)
            .border({ width: 1, color: '#33FFFFFF' }).padding({ left: 12, right: 12 }).stateEffect(true)
            .scale({ x: this.pressedControl === 'copy' ? 0.96 : 1, y: this.pressedControl === 'copy' ? 0.96 : 1 })
            .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.Friction })
            .onTouch((event: TouchEvent): void => { this.controlTouch('copy', event); })
            .accessibilityText('复制官方原图链接').onClick(() => { this.copyOriginalLink(); })
          Button(this.shareBusy ? '准备图片…' : '分享 / 保存').id('official-media-share')
            .constraintSize({ minHeight: 48 }).enabled(!this.shareBusy)
            .layoutWeight(1).buttonStyle(ButtonStyleMode.TEXTUAL).fontSize('14fp').fontWeight(FontWeight.Medium)
            .fontColor(Color.Black).backgroundColor(Color.White).borderRadius(24)
            .padding({ left: 12, right: 12 }).stateEffect(true).opacity(this.shareBusy ? 0.6 : 1)
            .scale({ x: this.pressedControl === 'share' ? 0.96 : 1, y: this.pressedControl === 'share' ? 0.96 : 1 })
            .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.Friction })
            .onTouch((event: TouchEvent): void => { this.controlTouch('share', event); })
            .accessibilityText('通过系统分享或保存原图').onClick(() => { this.shareOriginalImage(); })
        }.justifyContent(FlexAlign.Center).width('100%')
        if (this.mediaHint) {
          Text(this.mediaHint).id('official-media-hint').width('100%').fontSize('12fp').fontColor('#CCFFFFFF')
            .textAlign(TextAlign.Center)
            .transition(TransitionEffect.opacity(0).combine(TransitionEffect.translate({ y: 6 }))
              .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.Friction }))
            .accessibilityText(this.mediaHint)
        }
      }.width('100%').padding({ left: 20, right: 20, top: 16, bottom: 28 })
        .backgroundColor('#D9161618').borderRadius({ topLeft: 24, topRight: 24 }).align(Alignment.Bottom)
    }.width('100%').height('100%').backgroundColor(Color.Black)
      .transition(this.previewTransition())
      .animation({ duration: motionPresetOf(this.motionStyle).durationMs, curve: Curve.Friction })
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
          .bindContentCover(this.previewOpen, this.FullscreenPreview(), {
            transition: this.previewTransition(),
            onDisappear: (): void => { this.previewOpen = false; this.previewScale = 1; this.pressedControl = ''; }
          })
      } else {
        Text('图片暂时无法加载').id('official-image-error').fontColor($r('app.color.timeline_text_secondary'))
      }
    }.width('100%').height(236).clip(true).borderRadius(12).backgroundColor($r('app.color.timeline_surface_muted'))
  }
}

@Component
export struct OfficialMedia {
  @Prop @Watch('itemsChanged') items: PublicMedia[] = [];
  @Prop motionStyle: MotionStyle = 'fluid';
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
            OfficialImageFrame({ uri: media.url, label: media.description, motionStyle: this.motionStyle })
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
                OfficialImageFrame({ uri: media.preview, label: media.description || '视频封面', motionStyle: this.motionStyle })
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
