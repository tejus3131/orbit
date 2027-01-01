// The cross-tab session broadcast's unit contract (#114): an explicit
// sign-out ARMS at submit and stays silent until the session read
// confirms the end — the armed flip (and only it) speaks the strong
// message, exactly once. Any other session end speaks the weak one
// (flip the chrome, keep local data — ADR-0022). Sibling "tabs" (a
// second channel endpoint — a BroadcastChannel never delivers to the
// sender, and jsdom runs both endpoints in one realm) hear both shapes,
// ignore anything ill-formed, and stop hearing once disposed. The
// image-cache purge rides the arm: it reaches the ACTIVE worker, and a
// page with no service worker at all stays silent instead of throwing.
import { afterEach, describe, expect, it, vi } from 'vitest';

import { __testReset, armSignOut, broadcastSessionEnded, onSessionEnded } from './session-events';
import { afterSessionEnd, homeLandingPending, homeLandingSettled } from './next-path';

const CHANNEL = 'orbit-session';

/** A sibling tab's endpoint on the same channel. */
function sibling(): BroadcastChannel {
  return new BroadcastChannel(CHANNEL);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('session-events (#114)', () => {
  const disposers: Array<() => void> = [];
  const siblings: BroadcastChannel[] = [];

  afterEach(() => {
    __testReset();
    for (const dispose of disposers.splice(0)) dispose();
    for (const open of siblings.splice(0)) open.close();
    Reflect.deleteProperty(navigator, 'serviceWorker');
  });

  it('an armed sign-out posts nothing until the flip confirms it', async () => {
    const heard: unknown[] = [];
    const peer = sibling();
    siblings.push(peer);
    peer.onmessage = (event) => heard.push(event.data);
    armSignOut('u1');
    await settle();
    expect(heard).toEqual([]); // the POST is still in flight
    broadcastSessionEnded('u1'); // the session read flipped: the end is real
    await settle();
    expect(heard).toEqual([{ type: 'session-ended', userId: 'u1', explicit: true }]);
  });

  it('an explicit end heard by a sibling leaves a home landing pending until the next session begins', async () => {
    const dispose = onSessionEnded(() => {});
    disposers.push(dispose);
    // The sibling's own tab posts (a channel never delivers to its
    // sender — the ear here is this tab's).
    const peer = sibling();
    siblings.push(peer);
    peer.postMessage({ type: 'session-ended', userId: 'u1', explicit: true });
    await settle();
    // The sibling's flip is imminent: the board route's sign-in bounce
    // must yield to the home landing.
    expect(homeLandingPending()).toBe(true);
    expect(afterSessionEnd('/home')).toBe('/');
    homeLandingSettled();
    expect(homeLandingPending()).toBe(false);
    expect(afterSessionEnd('/home')).toBe('/auth?next=%2Fhome');
  });

  it('a weak end leaves no home landing', async () => {
    const dispose = onSessionEnded(() => {});
    disposers.push(dispose);
    const peer = sibling();
    siblings.push(peer);
    peer.postMessage({ type: 'session-ended', userId: 'u1', explicit: false }); // expiry-shaped
    await settle();
    expect(homeLandingPending()).toBe(false);
  });

  it('the armed strong message is spoken exactly once', async () => {
    const heard: unknown[] = [];
    const peer = sibling();
    siblings.push(peer);
    peer.onmessage = (event) => heard.push(event.data);
    armSignOut('u1');
    broadcastSessionEnded('u1');
    await settle();
    // A sibling that received the strong message re-arms for its own
    // flip — the multi-tab cascade: the third tab hears the same
    // explicit truth, not a weaker duplicate.
    armSignOut('u1');
    broadcastSessionEnded('u1');
    await settle();
    expect(heard).toEqual([
      { type: 'session-ended', userId: 'u1', explicit: true },
      { type: 'session-ended', userId: 'u1', explicit: true },
    ]);
  });

  it('an un-armed session end speaks the weak message (data stays)', async () => {
    const heard: unknown[] = [];
    const peer = sibling();
    siblings.push(peer);
    peer.onmessage = (event) => heard.push(event.data);
    broadcastSessionEnded('u1');
    await settle();
    expect(heard).toEqual([{ type: 'session-ended', userId: 'u1', explicit: false }]);
  });

  it('a later end of the same user is weak again (the arm was consumed)', async () => {
    const heard: unknown[] = [];
    const peer = sibling();
    siblings.push(peer);
    peer.onmessage = (event) => heard.push(event.data);
    armSignOut('u1');
    broadcastSessionEnded('u1');
    await settle();
    broadcastSessionEnded('u1'); // expiry of the NEXT session, hours later
    await settle();
    expect(heard).toEqual([
      { type: 'session-ended', userId: 'u1', explicit: true },
      { type: 'session-ended', userId: 'u1', explicit: false },
    ]);
  });

  it('the arm is for its own user: another user end stays weak', async () => {
    const heard: unknown[] = [];
    const peer = sibling();
    siblings.push(peer);
    peer.onmessage = (event) => heard.push(event.data);
    armSignOut('u1');
    broadcastSessionEnded('u2'); // an account switch, not the armed sign-out
    await settle();
    expect(heard).toEqual([{ type: 'session-ended', userId: 'u2', explicit: false }]);
  });

  it('siblings hear a session end once, and not after dispose', async () => {
    const heard: unknown[] = [];
    const dispose = onSessionEnded((ended) => heard.push(ended));
    disposers.push(dispose);
    const peer = sibling();
    siblings.push(peer);
    peer.postMessage({ type: 'session-ended', userId: 'u1', explicit: false });
    await settle();
    expect(heard).toEqual([{ type: 'session-ended', userId: 'u1', explicit: false }]);
    dispose();
    peer.postMessage({ type: 'session-ended', userId: 'u2', explicit: true });
    await settle();
    expect(heard).toEqual([{ type: 'session-ended', userId: 'u1', explicit: false }]);
  });

  it('ignores foreign and ill-formed messages on the channel', async () => {
    const handler = vi.fn();
    const dispose = onSessionEnded(handler);
    disposers.push(dispose);
    const peer = sibling();
    siblings.push(peer);
    peer.postMessage({ type: 'something-else', userId: 'u1', explicit: true });
    peer.postMessage({ type: 'session-ended', userId: 42, explicit: true });
    peer.postMessage({ type: 'session-ended', userId: 'u1' }); // no explicit
    peer.postMessage('not an object');
    await settle();
    expect(handler).not.toHaveBeenCalled();
  });

  it('arming asks the active worker to drop the image cache', async () => {
    const postMessage = vi.fn();
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: { ready: Promise.resolve({ active: { postMessage } }) },
    });
    try {
      armSignOut('u1');
      await settle();
      expect(postMessage).toHaveBeenCalledWith({ type: 'orbit-purge-images' });
    } finally {
      Reflect.deleteProperty(navigator, 'serviceWorker');
    }
  });

  it('stays quiet without a service worker', async () => {
    // jsdom ships no serviceWorker — the guard path, not a stub.
    expect(() => {
      armSignOut('u1');
    }).not.toThrow();
    await settle();
  });
});
