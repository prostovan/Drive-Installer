let _isBackSwiping = false;
let _isEdgeTouching = false;
let _resetTimer: ReturnType<typeof setTimeout> | null = null;
let _kbVisible = false;
const _listeners = new Set<() => void>();

function _notify() {
  _listeners.forEach((fn) => fn());
}

export const swipeState = {
  get isBackSwiping() {
    return _isBackSwiping;
  },
  get isEdgeTouching() {
    return _isEdgeTouching;
  },
  get isBlocking() {
    return _isBackSwiping || _isEdgeTouching;
  },
  get kbVisible() {
    return _kbVisible;
  },
  setKbVisible(v: boolean) {
    _kbVisible = v;
  },
  start() {
    if (_resetTimer) clearTimeout(_resetTimer);
    _isBackSwiping = true;
    _notify();
  },
  stop() {
    if (_resetTimer) clearTimeout(_resetTimer);
    _resetTimer = setTimeout(() => {
      _isBackSwiping = false;
      _isEdgeTouching = false;
      _resetTimer = null;
      _notify();
    }, 80);
  },
  touchEdge() {
    if (_resetTimer) clearTimeout(_resetTimer);
    _isEdgeTouching = true;
    _notify();
  },
  releaseEdge() {
    _isEdgeTouching = false;
    if (!_isBackSwiping) _notify();
  },
  subscribe(fn: () => void): () => void {
    _listeners.add(fn);
    return () => _listeners.delete(fn);
  },
};
