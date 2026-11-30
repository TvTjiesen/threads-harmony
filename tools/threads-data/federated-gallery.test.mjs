import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../../app/entry/src/main/ets/components/FederatedDetail.ets', import.meta.url), 'utf8');
const reader = readFileSync(new URL('../../app/entry/src/main/ets/model/ThreadsReader.ets', import.meta.url), 'utf8');
const mediaSources = reader.slice(reader.indexOf('const RELAY_ORIGIN'), reader.indexOf('function readMedia'))
  .replace(/^export /gm, '');
const image = source.slice(source.indexOf('struct FederatedImage'), source.indexOf('@Component\nexport struct FederatedDetail'))
  .replace('struct FederatedImage', 'class FederatedImage')
  .replace(/@(?:Prop|State) |\bprivate /g, '')
  .replace('Stack() {', 'Stack(() => {')
  .replace('}.width(', '}).width(');
const selection = source.slice(source.indexOf('  private currentAttachment()'), source.indexOf('  @Builder\n  MediaContent'))
  .replace('private ', '');
const cdn = 'https://files.mastodon.social/cache/media_attachments/files/111/222';
const first = { kind: 'image', url: `${cdn}/original/first.jpg`, preview: `${cdn}/small/first.jpg`, description: '第一张' };
const second = { ...first, url: `${cdn}/original/second.jpg`, description: '第二张' };

function gallery() {
  let current;
  let rendered;
  const node = (kind, value) => {
    const element = { kind, value };
    if (kind !== 'Stack') { rendered = element; }
    for (const attribute of ['width', 'height', 'objectFit', 'clip', 'borderRadius', 'backgroundColor', 'fontColor']) {
      element[attribute] = () => element;
    }
    for (const attribute of ['id', 'accessibilityText', 'onError', 'onComplete']) {
      element[attribute] = argument => { element[attribute + 'Value'] = argument; return element; };
    }
    return element;
  };
  const { FederatedImage, Detail } = runInNewContext(stripTypeScriptTypes(`${mediaSources}\n${image}\n` +
    `class Detail { ${selection} }\n({ FederatedImage, Detail });`), {
    Stack: children => { children(); return node('Stack'); }, Image: value => node('Image', value),
    Text: value => node('Text', value), ImageFit: { Contain: 0 }, $r: value => value
  });
  const detail = Object.assign(new Detail(), { post: { id: '123', media: [first, second] }, mediaIndex: 0, relay: false });
  return {
    detail,
    // Model keyed ArkUI removal/insertion; execute the production key, lifecycle and native callback wiring.
    render() {
      const [attachment] = detail.currentAttachment();
      if (!attachment || current?.key !== attachment.key) {
        current?.view.aboutToDisappear();
        current = undefined;
        if (!attachment) { return undefined; }
        const { key, media, relay } = attachment;
        const view = Object.assign(new FederatedImage(), { uri: media.url, label: media.description, relay });
        view.aboutToAppear();
        current = { key, view };
      }
      current.view.build();
      return { view: current.view, node: rendered, status: rendered.idValue };
    }
  };
}

test('gallery renders each attachment in its own native subtree, including video posters', () => {
  assert.match(source, /ForEach\(this\.currentAttachment\(\), \(attachment: FederatedAttachment\) => \{\s*this\.MediaContent\(attachment\.media, attachment\.relay, attachment\.source\)\s*\}, \(attachment: FederatedAttachment\) => attachment\.key\)/);
  assert.match(source, /FederatedImage\(\{ uri: media\.url, relay, label: media\.description, source \}\)/);
  assert.match(source, /FederatedImage\(\{ uri: media\.preview, relay, label: media\.description \|\| '视频封面', source \}\)/);

  const { detail, render } = gallery();
  const a = render();
  assert.equal(a.status, 'federated-image-loading');
  assert.equal(a.node.value, first.url);
  assert.equal(a.node.accessibilityTextValue, first.description);
  for (const event of [undefined, { loadingStatus: 0 }, { loadingStatus: 2 }]) {
    a.node.onCompleteValue(event);
    assert.equal(render().status, 'federated-image-loading');
  }
  a.node.onCompleteValue({ loadingStatus: 1 });
  assert.equal(render().status, 'federated-image-ready');
  detail.mediaIndex = 1;
  const b = render();
  assert.notEqual(b.view, a.view);
  assert.equal(b.node.value, second.url);
  assert.equal(b.status, 'federated-image-loading');
  b.node.onCompleteValue({ loadingStatus: 1 });
  assert.equal(render().status, 'federated-image-ready');
});

test('rapid A → B → A ignores late success and failure; current failure remains local', () => {
  const { detail, render } = gallery();
  const a = render();
  detail.mediaIndex = 1;
  const b = render();
  detail.mediaIndex = 0;
  const aAgain = render();
  assert.notEqual(aAgain.view, a.view);
  for (const previous of [a, b]) {
    previous.node.onCompleteValue({ loadingStatus: 1 });
    previous.node.onErrorValue();
    assert.equal(previous.view.loaded, false);
    assert.equal(previous.view.failed, false);
    assert.equal(render().status, 'federated-image-loading');
  }
  aAgain.node.onErrorValue();
  assert.equal(render().status, 'federated-image-error');
  aAgain.node.onCompleteValue({ loadingStatus: 1 });
  assert.equal(render().status, 'federated-image-error');
  detail.mediaIndex = 1;
  const bAgain = render();
  assert.equal(bAgain.status, 'federated-image-loading');
  bAgain.node.onCompleteValue({ loadingStatus: 1 });
  assert.equal(render().status, 'federated-image-ready');
  detail.post = { id: '124' };
  assert.equal(render(), undefined);
});

test('identity distinguishes duplicate URLs by attachment slot, source changes, posts and transport', () => {
  const { detail, render } = gallery();
  detail.post.media[1] = first;
  const direct = render();
  assert.equal(render().view, direct.view, 'unchanged identity is not remounted');
  detail.mediaIndex = 1;
  const duplicate = render();
  assert.notEqual(duplicate.view, direct.view);
  assert.equal(duplicate.node.value, direct.node.value);
  detail.relay = true;
  const relayed = render();
  assert.notEqual(relayed.view, duplicate.view);
  assert.equal(relayed.node.value, `http://127.0.0.1:18950/v1/public-media?url=${encodeURIComponent(first.url)}`);
  detail.post.media[1] = second;
  const replacement = render();
  assert.notEqual(replacement.view, relayed.view);
  detail.post = { ...detail.post, id: '124' };
  assert.notEqual(render().view, replacement.view);
});
