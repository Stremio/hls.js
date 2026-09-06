import sinon from 'sinon';

import Hls from '../../../src/hls';
import { Events } from '../../../src/events';
import { FragmentTracker } from '../../../src/controller/fragment-tracker';
import { Fragment } from '../../../src/loader/fragment';
import { PlaylistLevelType } from '../../../src/types/loader';
import { AttrList } from '../../../src/utils/attr-list';
import KeyLoader from '../../../src/loader/key-loader';
import { SubtitleStreamController } from '../../../src/controller/subtitle-stream-controller';
import { State } from '../../../src/controller/base-stream-controller';

const mediaMock = {
  currentTime: 0,
  buffered: { length: 0 },
  addEventListener() {},
  removeEventListener() {},
};

const tracksMock = [
  {
    id: 0,
    details: { url: '', fragments: [] },
    attrs: new AttrList(),
  },
  {
    id: 1,
    attrs: new AttrList(),
  },
];

function subtitleFragment(level) {
  const frag = new Fragment(PlaylistLevelType.SUBTITLE, '');
  frag.level = level;
  frag.sn = 7;
  frag.start = 60;
  frag.duration = 10;
  return frag;
}

describe('SubtitleStreamController', function () {
  let hls;
  let fragmentTracker;
  let keyLoader;
  let subtitleStreamController;

  beforeEach(function () {
    hls = new Hls({});
    mediaMock.currentTime = 0;
    fragmentTracker = new FragmentTracker(hls);
    keyLoader = new KeyLoader({});

    subtitleStreamController = new SubtitleStreamController(
      hls,
      fragmentTracker,
      keyLoader,
    );

    subtitleStreamController.onMediaAttached(Events.MEDIA_ATTACHED, {
      media: mediaMock,
    });
  });

  afterEach(function () {
    subtitleStreamController.onMediaDetaching(Events.MEDIA_DETACHING, {
      media: mediaMock,
    });
    hls.destroy();
  });

  describe('onSubtitleTracksUpdate', function () {
    beforeEach(function () {
      hls.trigger(Events.SUBTITLE_TRACKS_UPDATED, {
        subtitleTracks: tracksMock,
      });
    });

    it('should update tracks list', function () {
      expect(subtitleStreamController.levels).to.have.lengthOf(2);
      expect(subtitleStreamController.levels[0]).to.deep.include(tracksMock[0]);
      expect(subtitleStreamController.levels[1]).to.deep.include(tracksMock[1]);
    });

    it('initializes a buffer for every track in the first subtitle group', function () {
      expect(subtitleStreamController.tracksBuffered).to.deep.equal([[], []]);
    });

    it('initializes buffers again when a new manifest reuses the same tracks', function () {
      subtitleStreamController.tracksBuffered[0].push({ start: 60, end: 70 });
      subtitleStreamController.onManifestLoading();
      hls.trigger(Events.SUBTITLE_TRACKS_UPDATED, {
        subtitleTracks: tracksMock,
      });

      expect(subtitleStreamController.tracksBuffered).to.deep.equal([[], []]);
    });

    it('resets the old request when a replacement group reuses the track id', function () {
      const frag = subtitleFragment(0);
      const abortRequests = sinon.spy(frag, 'abortRequests');
      subtitleStreamController.currentTrackId = 0;
      subtitleStreamController.fragCurrent = frag;
      subtitleStreamController.state = State.FRAG_LOADING;
      sinon.stub(subtitleStreamController, 'setInterval');
      const replacementTracks = tracksMock.map((track) => ({
        ...track,
        attrs: new AttrList({ NAME: 'Replacement ' + track.id }),
      }));

      hls.trigger(Events.SUBTITLE_TRACKS_UPDATED, {
        subtitleTracks: replacementTracks,
      });
      hls.trigger(Events.SUBTITLE_TRACK_SWITCH, { id: 0 });

      expect(abortRequests).to.have.been.calledOnce;
      expect(subtitleStreamController.fragCurrent).to.equal(null);
      expect(subtitleStreamController.state).to.equal(State.IDLE);
    });
  });

  describe('onSubtitleTrackSwitch', function () {
    beforeEach(function () {
      subtitleStreamController.levels = tracksMock;
      subtitleStreamController.clearInterval = sinon.spy();
      subtitleStreamController.setInterval = sinon.spy();

      hls.trigger(Events.SUBTITLE_TRACK_SWITCH, {
        id: 0,
      });
    });

    it('should call setInterval if details available', function () {
      expect(subtitleStreamController.setInterval).to.have.been.calledOnce;
    });

    it('should call clearInterval if no tracks present', function () {
      subtitleStreamController.levels = [];
      hls.trigger(Events.SUBTITLE_TRACK_SWITCH, {
        id: 0,
      });
      expect(subtitleStreamController.clearInterval).to.have.been.calledOnce;
    });

    it('should call clearInterval if new track id === -1', function () {
      hls.trigger(Events.SUBTITLE_TRACK_SWITCH, {
        id: -1,
      });
      expect(subtitleStreamController.clearInterval).to.have.been.calledOnce;
    });

    it('aborts the old request and allows the new track to load', function () {
      const frag = subtitleFragment(0);
      const abortRequests = sinon.spy(frag, 'abortRequests');
      fragmentTracker.onFragLoaded(Events.FRAG_LOADED, { frag });
      subtitleStreamController.fragCurrent = frag;
      subtitleStreamController.fragPrevious = frag;
      subtitleStreamController.state = State.FRAG_LOADING;

      hls.trigger(Events.SUBTITLE_TRACK_SWITCH, { id: 1 });

      expect(abortRequests).to.have.been.calledOnce;
      expect(fragmentTracker.hasFragment(frag)).to.equal(false);
      expect(subtitleStreamController.fragCurrent).to.equal(null);
      expect(subtitleStreamController.fragPrevious).to.equal(null);
      expect(subtitleStreamController.state).to.equal(State.IDLE);
    });

    it('preserves the current request when the selected track is unchanged', function () {
      const frag = subtitleFragment(0);
      const abortRequests = sinon.spy(frag, 'abortRequests');
      subtitleStreamController.fragCurrent = frag;
      subtitleStreamController.state = State.FRAG_LOADING;

      hls.trigger(Events.SUBTITLE_TRACK_SWITCH, { id: 0 });

      expect(abortRequests).not.to.have.been.called;
      expect(subtitleStreamController.fragCurrent).to.equal(frag);
      expect(subtitleStreamController.state).to.equal(State.FRAG_LOADING);
    });

    it('preserves buffered fragments when switching away', function () {
      const frag = subtitleFragment(0);
      fragmentTracker.fragBuffered(frag, true);
      subtitleStreamController.fragCurrent = frag;
      subtitleStreamController.tracksBuffered = [[{ start: 60, end: 70 }], []];
      subtitleStreamController.state = State.IDLE;

      hls.trigger(Events.SUBTITLE_TRACK_SWITCH, { id: 1 });

      expect(fragmentTracker.hasFragment(frag)).to.equal(true);
      expect(subtitleStreamController.tracksBuffered[0]).to.deep.equal([
        { start: 60, end: 70 },
      ]);
    });

    it('does not restart a stopped controller when switching tracks', function () {
      subtitleStreamController.stopLoad();

      hls.trigger(Events.SUBTITLE_TRACK_SWITCH, { id: 1 });

      expect(subtitleStreamController.state).to.equal(State.STOPPED);
    });
  });

  describe('onSubtitleFragProcessed', function () {
    let currentFrag;

    beforeEach(function () {
      currentFrag = subtitleFragment(1);
      subtitleStreamController.currentTrackId = 1;
      subtitleStreamController.fragCurrent = currentFrag;
      subtitleStreamController.fragPrevious = null;
      subtitleStreamController.tracksBuffered = [[], []];
      subtitleStreamController.state = State.FRAG_LOADING;
      sinon.stub(subtitleStreamController, 'tick');
      sinon.spy(fragmentTracker, 'fragBuffered');
    });

    it('buffers a successful completion for the active fragment', function () {
      subtitleStreamController.onSubtitleFragProcessed(
        Events.SUBTITLE_FRAG_PROCESSED,
        { frag: currentFrag, success: true },
      );

      expect(subtitleStreamController.fragPrevious).to.equal(currentFrag);
      expect(subtitleStreamController.state).to.equal(State.IDLE);
      expect(subtitleStreamController.tracksBuffered).to.deep.equal([
        [],
        [{ start: 60, end: 70 }],
      ]);
      expect(fragmentTracker.fragBuffered).to.have.been.calledWith(currentFrag);
    });

    [true, false].forEach(function (success) {
      it(`ignores an old track completion with success=${success}`, function () {
        subtitleStreamController.onSubtitleFragProcessed(
          Events.SUBTITLE_FRAG_PROCESSED,
          { frag: subtitleFragment(0), success },
        );

        expect(subtitleStreamController.fragCurrent).to.equal(currentFrag);
        expect(subtitleStreamController.fragPrevious).to.equal(null);
        expect(subtitleStreamController.state).to.equal(State.FRAG_LOADING);
        expect(subtitleStreamController.tracksBuffered).to.deep.equal([[], []]);
        expect(fragmentTracker.fragBuffered).not.to.have.been.called;
      });
    });

    it('ignores a previous source with the same track and sequence number', function () {
      subtitleStreamController.onSubtitleFragProcessed(
        Events.SUBTITLE_FRAG_PROCESSED,
        { frag: subtitleFragment(1), success: true },
      );

      expect(subtitleStreamController.fragPrevious).to.equal(null);
      expect(subtitleStreamController.state).to.equal(State.FRAG_LOADING);
      expect(subtitleStreamController.tracksBuffered).to.deep.equal([[], []]);
    });

    it('ignores completions after subtitles are disabled', function () {
      subtitleStreamController.onSubtitleTrackSwitch(
        Events.SUBTITLE_TRACK_SWITCH,
        { id: -1 },
      );
      subtitleStreamController.onSubtitleFragProcessed(
        Events.SUBTITLE_FRAG_PROCESSED,
        { frag: currentFrag, success: true },
      );

      expect(subtitleStreamController.fragCurrent).to.equal(null);
      expect(subtitleStreamController.fragPrevious).to.equal(null);
      expect(subtitleStreamController.tracksBuffered).to.deep.equal([[], []]);
    });

    it('does not revive the controller after media detachment', function () {
      subtitleStreamController.onMediaDetaching();
      subtitleStreamController.onSubtitleFragProcessed(
        Events.SUBTITLE_FRAG_PROCESSED,
        { frag: currentFrag, success: true },
      );

      expect(subtitleStreamController.fragPrevious).to.equal(null);
      expect(subtitleStreamController.state).to.equal(State.STOPPED);
      expect(subtitleStreamController.tracksBuffered).to.deep.equal([]);
    });
  });

  describe('onError', function () {
    [true, false].forEach(function (current) {
      it(`${
        current ? 'handles an active' : 'ignores an old'
      } subtitle error`, function () {
        const frag = subtitleFragment(1);
        const abortRequests = sinon.spy(frag, 'abortRequests');
        subtitleStreamController.currentTrackId = 1;
        subtitleStreamController.fragCurrent = frag;
        subtitleStreamController.state = State.FRAG_LOADING;

        subtitleStreamController.onError(Events.ERROR, {
          frag: current ? frag : subtitleFragment(0),
        });

        expect(abortRequests.callCount).to.equal(current ? 1 : 0);
        expect(subtitleStreamController.state).to.equal(
          current ? State.IDLE : State.FRAG_LOADING,
        );
      });
    });
  });

  describe('subtitle decryption', function () {
    [true, false].forEach(function (success) {
      it(`ignores an old decryption ${
        success ? 'success' : 'failure'
      }`, async function () {
        const frag = subtitleFragment(0);
        sinon.stub(frag, 'decryptdata').get(() => ({
          method: 'AES-128',
          key: new Uint8Array(16),
          iv: new Uint8Array(16),
        }));
        subtitleStreamController.currentTrackId = 0;
        subtitleStreamController.fragCurrent = frag;
        const decrypt = sinon.stub(
          subtitleStreamController.decrypter,
          'decrypt',
        );
        if (success) {
          decrypt.resolves(new ArrayBuffer(16));
        } else {
          decrypt.rejects(new Error('Old decryption failed'));
        }
        const trigger = sinon.spy(hls, 'trigger');

        subtitleStreamController._handleFragmentLoadComplete({
          frag,
          payload: new ArrayBuffer(16),
        });
        subtitleStreamController.onSubtitleTrackSwitch(
          Events.SUBTITLE_TRACK_SWITCH,
          { id: 1 },
        );
        const currentFrag = subtitleFragment(1);
        subtitleStreamController.fragCurrent = currentFrag;
        subtitleStreamController.state = State.FRAG_LOADING;
        await new Promise((resolve) => self.setTimeout(resolve, 0));

        expect(trigger).not.to.have.been.calledWith(Events.FRAG_DECRYPTED);
        expect(trigger).not.to.have.been.calledWith(Events.ERROR);
        expect(subtitleStreamController.fragCurrent).to.equal(currentFrag);
        expect(subtitleStreamController.state).to.equal(State.FRAG_LOADING);
        trigger.restore();
      });

      it(`handles an active decryption ${
        success ? 'success' : 'failure'
      }`, async function () {
        const frag = subtitleFragment(0);
        sinon.stub(frag, 'decryptdata').get(() => ({
          method: 'AES-128',
          key: new Uint8Array(16),
          iv: new Uint8Array(16),
        }));
        subtitleStreamController.currentTrackId = 0;
        subtitleStreamController.fragCurrent = frag;
        subtitleStreamController.state = State.FRAG_LOADING;
        const decrypt = sinon.stub(
          subtitleStreamController.decrypter,
          'decrypt',
        );
        const payload = new ArrayBuffer(16);
        if (success) {
          decrypt.resolves(payload);
        } else {
          decrypt.rejects(new Error('Active decryption failed'));
        }
        const trigger = sinon.stub(hls, 'trigger');

        subtitleStreamController._handleFragmentLoadComplete({ frag, payload });
        await new Promise((resolve) => self.setTimeout(resolve, 0));

        if (success) {
          expect(trigger).to.have.been.calledWith(
            Events.FRAG_DECRYPTED,
            sinon.match({ frag, payload }),
          );
          expect(trigger).not.to.have.been.calledWith(Events.ERROR);
        } else {
          expect(trigger).to.have.been.calledWith(
            Events.ERROR,
            sinon.match({ frag }),
          );
          expect(subtitleStreamController.state).to.equal(State.IDLE);
        }
        trigger.restore();
      });
    });
  });

  describe('onSubtitleTrackLoaded', function () {
    beforeEach(function () {
      subtitleStreamController.setInterval = sinon.spy();
      subtitleStreamController.levels = tracksMock;
    });

    // Details are in subtitle-track-controller.js' onSubtitleTrackLoaded handler
    it('should handle the event if the data matches the current track', function () {
      const details = { foo: 'bar', fragments: [] };
      subtitleStreamController.currentTrackId = 1;
      hls.trigger(Events.SUBTITLE_TRACK_LOADED, {
        id: 1,
        details: details,
      });
      expect(subtitleStreamController.levels[1].details).to.equal(details);
    });

    it('should ignore the event if the data does not match the current track', function () {
      const details = { foo: 'bar', fragments: [] };
      subtitleStreamController.currentTrackId = 0;
      hls.trigger(Events.SUBTITLE_TRACK_LOADED, {
        id: 1,
        details,
      });
      expect(subtitleStreamController.levels[0].details).to.not.equal(details);
      expect(subtitleStreamController.setInterval).to.not.have.been.called;
    });

    it('should ignore the event if there are no tracks, or the id is not within the tracks array', function () {
      subtitleStreamController.levels = [];
      subtitleStreamController.trackId = 0;
      const details = { foo: 'bar', fragments: [] };
      hls.trigger(Events.SUBTITLE_TRACK_LOADED, {
        id: 0,
        details,
      });
      expect(subtitleStreamController.levels[0]).to.not.exist;
      expect(subtitleStreamController.setInterval).to.not.have.been.called;
    });
  });

  describe('onMediaSeeking', function () {
    it('nulls fragPrevious when seeking away from fragCurrent', function () {
      subtitleStreamController.fragCurrent = new Fragment(
        PlaylistLevelType.MAIN,
        '',
      );
      subtitleStreamController.fragCurrent.start = 1000;
      subtitleStreamController.fragCurrent.duration = 10;
      subtitleStreamController.fragPrevious = new Fragment(
        PlaylistLevelType.MAIN,
        '',
      );
      subtitleStreamController.onMediaSeeking();
      expect(subtitleStreamController.fragPrevious).to.not.exist;
    });
  });
});
