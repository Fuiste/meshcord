// Chromium presents a frame containing this marker only after the matching row is in the visible transcript.
export async function installPaintProbe(app, page, legacy = false) {
  await page.evaluate((legacy) => {
    const marker = document.createElement('span');
    marker.ariaHidden = 'true';
    marker.style.cssText =
      'position:fixed;left:0;top:0;width:16px;height:16px;z-index:2147483647;pointer-events:none;';
    document.body.append(marker);
    let visibilityChanges = 0;
    document.addEventListener('visibilitychange', () => {
      visibilityChanges++;
    });
    window.meshcordBenchVisibility = () => ({
      visibility: document.visibilityState,
      document_focused: document.hasFocus(),
      visibility_changes: visibilityChanges,
    });
    // Use a separate marker color before warm-up to observe both renderer and capture cadence.
    window.meshcordBenchCadence = () =>
      new Promise((done) => {
        const intervals = [];
        const previous = marker.style.background;
        let frame = 0,
          request,
          last;
        const finish = () => {
          clearTimeout(timeout);
          cancelAnimationFrame(request);
          marker.style.background = previous;
          done(intervals);
        };
        const tick = (now) => {
          if (last !== undefined) intervals.push(now - last);
          last = now;
          marker.style.background = 'rgb(2,' + ++frame + ',178)';
          if (frame >= 48) finish();
          else request = requestAnimationFrame(tick);
        };
        const timeout = setTimeout(finish, 2500);
        request = requestAnimationFrame(tick);
      });
    let expected = null,
      scheduled = false;
    function inspect() {
      scheduled = false;
      if (!expected) return;
      const chat = document.querySelector(legacy ? '[data-chat-scroll-root]' : '.station-chat'),
        entries = chat?.querySelectorAll(legacy ? '[data-chat-message-key]' : '.station-message');
      const row = legacy
          ? Array.from(entries ?? []).find((item) =>
              Array.from(item.querySelectorAll('*')).some(
                (el) => el.childElementCount === 0 && el.textContent === expected.text,
              ),
            )
          : entries?.[entries.length - 1],
        transcript = legacy ? chat : row?.parentElement;
      if (!row || !transcript || !chat) return;
      // The text is globally unique in the fixture. Verify the packaged DOM's message id separately.
      if (
        !legacy &&
        !Array.from(row.querySelectorAll('p')).some((p) => p.textContent === expected.text)
      )
        return;
      const r = row.getBoundingClientRect(),
        clip = transcript.getBoundingClientRect();
      if (r.top >= clip.bottom || r.bottom <= clip.top) return;
      if (
        expected.conversation &&
        chat.dataset.conversationId &&
        chat.dataset.conversationId !== expected.conversation
      )
        return;
      const { token } = expected;
      window.meshcordBenchObserved = {
        token,
        readyAt: Date.now(),
        id: (legacy ? row.dataset.chatMessageKey : row.dataset.messageId) ?? null,
        conversation: chat.dataset.conversationId ?? null,
      };
      expected = null;
      marker.style.background =
        'rgb(' + String(1 + (token >> 8)) + ',' + String(token & 255) + ',179)';
    }
    function schedule() {
      if (expected && !scheduled) {
        scheduled = true;
        requestAnimationFrame(inspect);
      }
    }
    new MutationObserver(schedule).observe(document.querySelector('#root'), {
      childList: true,
      subtree: true,
      characterData: true,
    });
    document.addEventListener('scroll', schedule, true);
    window.meshcordBenchArm = (spec) => {
      expected = spec;
      schedule();
    };
  }, legacy);
  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0],
      clocks = new Map();
    const focus = { gained: 0, lost: 0 };
    win.on('focus', () => {
      focus.gained++;
    });
    win.on('blur', () => {
      focus.lost++;
    });
    globalThis.meshcordBenchWindow = () => ({
      focused: win.isFocused(),
      visible: win.isVisible(),
      minimized: win.isMinimized(),
      focus_gained: focus.gained,
      focus_lost: focus.lost,
    });
    win.webContents.beginFrameSubscription(false, (image) => {
      const ns = process.hrtime.bigint();
      const capturedAt = Date.now();
      const pixel = image.crop({ x: 4, y: 4, width: 1, height: 1 }).toBitmap();
      if (
        pixel[0] === 178 &&
        pixel[2] === 2 &&
        globalThis.meshcordBenchCapture &&
        !globalThis.meshcordBenchCapture.has(pixel[1])
      ) {
        globalThis.meshcordBenchCapture.set(pixel[1], ns);
      }
      if (pixel[0] !== 179 || pixel[2] < 1) return;
      const token = ((pixel[2] - 1) << 8) | pixel[1];
      if (clocks.has(token)) return;
      clocks.set(token, { ns: ns.toString(), capturedAt });
    });
    globalThis.meshcordBenchClocks = clocks;
  });
}

/** Include focus changes for the whole measured scenario, including its warm-up. */
export async function observeFrameScenario(app, page, metric) {
  const captureState = async () => ({
    ...(await app.evaluate(() => globalThis.meshcordBenchWindow())),
    ...(await page.evaluate(() => window.meshcordBenchVisibility())),
  });
  await app.evaluate(() => {
    globalThis.meshcordBenchCapture = new Map();
  });
  const renderer = await page.evaluate(() => window.meshcordBenchCadence());
  const captured = await app.evaluate(() => {
    const times = Array.from(globalThis.meshcordBenchCapture.values());
    globalThis.meshcordBenchCapture = undefined;
    return times.slice(1).map((t, i) => Number(t - times[i]) / 1e6);
  });
  const start = await captureState();
  return async () => {
    const end = await captureState();
    return {
      start,
      end,
      focus_losses: end.focus_lost - start.focus_lost,
      visibility_changes: end.visibility_changes - start.visibility_changes,
      calibration_raf: renderer.length ? metric(renderer) : { samples: 0 },
      calibration_capture: captured.length ? metric(captured) : { samples: 0 },
    };
  };
}

export async function untilPaint(app, page, spec) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const frame = await app.evaluate(
      (_e, token) => globalThis.meshcordBenchClocks.get(token) ?? null,
      spec.token,
    );
    if (frame) {
      const observed = await page.evaluate(() => window.meshcordBenchObserved);
      if (observed?.token !== spec.token) throw Error('visible row and compositor token disagree');
      return {
        ns: BigInt(frame.ns),
        markerToCaptureMs: frame.capturedAt - observed.readyAt,
        ...observed,
      };
    }
    await new Promise((done) => setTimeout(done, 5));
  }
  const detail = await page.evaluate(() => ({
    title: document.querySelector('.station-chat h1')?.textContent,
    last: document.querySelector('.station-message:last-of-type p')?.textContent,
    marker: window.meshcordBenchObserved,
  }));
  throw Error('frame timed out for ' + JSON.stringify(spec) + ' ' + JSON.stringify(detail));
}
