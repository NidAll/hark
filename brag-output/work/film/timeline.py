"""Voice takes + what Hark typed -> one timeline for picture and sound."""
import json, numpy as np, soundfile as sf, subprocess, sys, os, tempfile
S=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); V=S+'/voice/'; F=S+'/film/'
TMP=tempfile.mkdtemp(); SR=48000; BEAT=.5
# take, tempo (1 = as spoken), key press on this beat time, release time, silences to tighten [(from,to,keep)]
CFG=json.load(open(F+'cast.json'))
def stretch(x,k):
    if abs(k-1)<1e-3: return x
    sf.write(TMP+'/a.wav',x,SR); subprocess.run(['ffmpeg','-v','error','-y','-i',TMP+'/a.wav','-af',f'rubberband=tempo={k}:pitchq=quality:transients=smooth',TMP+'/b.wav'],check=True); return sf.read(TMP+'/b.wav')[0]
dur=CFG['dur']; bus=np.zeros(int(dur*SR)+SR); segs=[]
for c in CFG['segs']:
    x,sr=sf.read(V+c['take']+'.flac'); assert sr==SR; x=x if x.ndim==1 else x.mean(1)
    j=json.load(open(V+c['take']+'.json')); words=[dict(t0=w[0],t1=w[1],text=w[2]) for w in j['words']]
    for a,b,keep in sorted(c.get('cut',[]),reverse=True):   # shorten a pause from a..b to `keep`
        ia,ib=int((a+keep/2)*SR),int((b-keep/2)*SR); n=int(.02*SR); f=np.linspace(0,1,n)
        mid=x[ia-n:ia]*(1-f)+x[ib-n:ib]*f; x=np.r_[x[:ia-n],mid,x[ib:]]; d=(ib-ia)/SR
        for w in words:
            for k in('t0','t1'):
                if w[k]>=b-keep/2: w[k]-=d
                elif w[k]>a+keep/2: w[k]=a+keep/2
    k=c.get('tempo',1); x=stretch(x,k); x=x*(10**(-20/20)/np.sqrt((x[np.abs(x)>.01]**2).mean()))
    at=c['voice']; n=int(.004*SR); x[:n]*=np.linspace(0,1,n); x[-n*4:]*=np.linspace(1,0,n*4)
    i=int(at*SR); bus[i:i+len(x)]+=x
    W=[dict(t0=round(at+w['t0']/k,3),t1=round(at+w['t1']/k,3),text=w['text']) for w in words]
    end=at+len(x)/SR; segs.append(dict(lang=c['lang'],text=j['text'],words=W,press=c['press'],release=c['release'],voice=at,end=round(end,3))); print(c['take'],'ends',round(end,2),'release',c['release'],j['text'],[(w['text'],w['t0']) for w in W])
bus=bus[:int(dur*SR)]; sf.write(F+'voice.wav',bus,SR)
# envelope for the lips, peaks for the paper edge
h=SR//500; n=len(bus)//h; b=bus[:n*h].reshape(n,h); up=np.maximum(b.max(1),0); dn=np.maximum((-b).max(1),0)
g=lambda y,s:np.convolve(y,(lambda k:k/k.sum())(np.exp(-.5*(np.arange(-int(4*s),int(4*s)+1)/s)**2)),'same')
m=np.percentile(np.maximum(up,dn),99.3); up=np.clip(g(up,1.6)/m,0,1.15); dn=np.clip(g(dn,1.6)/m,0,1.15)
rms=np.sqrt((b**2).mean(1)); env=np.clip(g(rms,9)/np.percentile(rms,97),0,1)**.8
json.dump(dict(dur=dur,fps=30,segs=segs,beats=CFG.get('beats',{}),rate=500,up=[round(float(v),3) for v in up],dn=[round(float(v),3) for v in dn],env=[round(float(v),3) for v in env[::5]]),open(F+'timeline.json','w'),ensure_ascii=False)
