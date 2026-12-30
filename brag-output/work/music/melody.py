"""Syllables and their pitch out of the voice bus: the raw material of the score."""
import json, os, numpy as np, soundfile as sf
from scipy.signal import butter, sosfiltfilt, find_peaks
H=os.path.dirname(os.path.abspath(__file__))+'/'; F=H+'../film/'
x,sr=sf.read(F+'voice.wav'); T=json.load(open(F+'timeline.json'))
b=sosfiltfilt(butter(3,[250,2600],'band',fs=sr,output='sos'),x); h=sr//200
e=np.sqrt(np.convolve(b**2,np.hanning(int(.045*sr))/np.hanning(int(.045*sr)).sum(),'same'))[::h]
def f0(t,lo=80,hi=420):
    n=int(.05*sr); i=int(t*sr); w=x[max(0,i-n//2):i+n//2]; 
    if len(w)<n: return 0,0
    w=(w-w.mean())*np.hanning(len(w)); s=np.fft.irfft(np.abs(np.fft.rfft(w,4*n))**2); a=np.hanning(len(w)); r=np.fft.irfft(np.abs(np.fft.rfft(a,4*n))**2)
    c=s[:n]/np.maximum(r[:n],1e-9); c/=c[0]; l,u=int(sr/hi),int(sr/lo); k=l+np.argmax(c[l:u]-.0004*np.arange(u-l)); return sr/k,c[k]
out=[]
for g in T['segs']:
    a,z=int(g['voice']*200),int((g['end']+.05)*200); s=e[a:z]; pk,_=find_peaks(s,height=s.max()*.13,distance=int(.105*200),prominence=s.max()*.05); syl=[]
    for p in pk:
        t=(a+p)/200; j=p
        while j>0 and s[j-1]<s[j] and s[j]>.45*s[p]: j-=1
        fs=[f0(t+d) for d in(-.02,-.01,0,.01,.02,.03,.04)]; fs=[f for f,c in fs if c>.45]
        syl.append(dict(t=round((a+j)/200,3),pk=round(t,3),f=round(float(np.median(fs)),1) if fs else 0,v=round(float(s[p]/s.max()),2)))
    out.append(syl); print(g['lang'],len(syl)); print(' '.join(f"{q['t']:.2f}:{q['f']:.0f}({69+12*np.log2(q['f']/440) if q['f'] else 0:.1f})" for q in syl))
json.dump(out,open(H+'syl.json','w'))
m=np.array([69+12*np.log2(q['f']/440) for s in out for q in s if q['f']]); w=np.array([q['v'] for s in out for q in s if q['f']])
N='C C# D Eb E F F# G Ab A Bb B'.split()
for name,sc in dict(major=[0,2,4,5,7,9,11],penta=[0,2,4,7,9]).items():
    r=[]
    for k in range(12):
        d=np.abs((m[:,None]-(np.array(sc)+k)[None]+6)%12-6).min(1); r.append((float((d*w).sum()/w.sum()),N[k]))
    print(name,[(n,round(v,2)) for v,n in sorted(r)[:5]])
