# minimal shim for ratelimit (wheel fails to build here)
import functools, time, threading
def limits(calls=15, period=900, **kw):
    lock=threading.Lock(); hist=[]
    def deco(f):
        @functools.wraps(f)
        def w(*a, **k):
            with lock:
                now=time.monotonic(); hist[:]=[t for t in hist if now-t<period]
                if len(hist)>=calls: time.sleep(period-(now-hist[0]))
                hist.append(time.monotonic())
            return f(*a, **k)
        return w
    return deco
def sleep_and_retry(f): return f
RateLimitDecorator=limits
class RateLimitException(Exception): pass
