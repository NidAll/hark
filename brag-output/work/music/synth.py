"""Small instruments made of sines, plucked delays and paper noise. All mono, 48 kHz, peak about 1."""
import numpy as np
from scipy.signal import butter, sosfilt, sosfiltfilt, lfilter, fftconvolve
SR=48000; rng=np.random.default_rng(7)
T=lambda d:np.arange(int(d*SR))/SR
hz=lambda m:440*2**((m-69)/12)
def filt(x,f,kind,o=2):
    f=np.clip(np.array(f,float),15,SR/2*.95); return sosfilt(butter(o,f if f.ndim==0 or len(np.atleast_1d(f))>1 else float(f),kind,fs=SR,output='sos'),x)
lp=lambda x,f,o=2:filt(x,f,'low',o); hp=lambda x,f,o=2:filt(x,f,'high',o); bp=lambda x,a,b,o=2:filt(x,[a,b],'band',o)
noise=lambda d:rng.standard_normal(int(d*SR))
norm=lambda x,p=1.:x/(np.abs(x).max()+1e-9)*p
def fade(x,a=.002,b=.02):
    n,m=int(a*SR),int(b*SR); x=x.copy(); x[:n]*=np.sin(np.linspace(0,np.pi/2,n))**2; x[-m:]*=np.cos(np.linspace(0,np.pi/2,m))**2; return x
# ---- tuned
def kalimba(m,v=1.,d=1.9):
    f=hz(m); t=T(d); k=(440/f)**.4; y=np.sin(2*np.pi*f*t)*np.exp(-t/(.62*k))+.16*np.sin(2*np.pi*2.003*f*t+.4)*np.exp(-t/(.22*k))+.13*v*np.sin(2*np.pi*5.42*f*t)*np.exp(-t/.075)+.05*v*np.sin(2*np.pi*min(14.1*f,15000)*t)*np.exp(-t/.02)
    n=bp(noise(.03),700,3200)*np.exp(-T(.03)/.005); y[:len(n)]+=.10*n; return fade(y,.0012,.08)*.8*v
def marimba(m,v=1.,d=1.1):
    f=hz(m); t=T(d); k=(330/f)**.55; y=np.sin(2*np.pi*f*t)*np.exp(-t/(.30*k))+.22*v*np.sin(2*np.pi*3.93*f*t)*np.exp(-t/(.085*k))+.07*v*np.sin(2*np.pi*min(9.5*f,16000)*t)*np.exp(-t/.022)
    n=lp(noise(.03),900)*np.exp(-T(.03)/.006); y[:len(n)]+=.35*n; return fade(y,.001,.06)*.8*v
def nylon(m,v=1.,d=1.6,bright=.5,pick=.17):
    f=hz(m); n=int(d*SR); P=SR/f; damp=.5-.16*bright; N=int(P-damp-1e-6); fr=P-damp-N
    ex=noise(P/SR*1.0+.002); L=len(ex); ex*=np.hanning(L)**.3; ex=lp(ex,1300+2600*v*bright); q=int(P*pick); ex2=np.r_[ex,np.zeros(q)]; ex2[q:]-=.85*ex; x=np.zeros(n); x[:len(ex2)]=ex2
    g=10**(-3*P/SR/(1.15*(220/f)**.35)); a=np.zeros(N+3); a[0]=1; h=np.convolve([1-fr,fr],[1-damp,damp]); a[N:N+3]-=g*h; y=lfilter([1.],a,x)
    y=y+.6*bp(y,95,135)+.45*bp(y,190,260)+.25*bp(y,380,470); return fade(np.tanh(2.2*norm(hp(y,70))),.0008,.10)*.75*v
def ep(m,v=1.,d=2.2,tau=.95):
    f=hz(m); t=T(d); idx=(.55+.9*v)*np.exp(-t/.30); y=np.sin(2*np.pi*f*t+idx*np.sin(2*np.pi*f*t))+.10*v*np.sin(2*np.pi*f*t+.5*np.exp(-t/.05)*np.sin(2*np.pi*14*f*t))*np.exp(-t/.12); return fade(y*np.exp(-t/(tau*(262/f)**.3)),.003,.15)*.6*v
def pad(ms,d,cut=(500,1100),a=.6,r=.8,det=.07):
    t=T(d); L=np.zeros(len(t)); R=np.zeros(len(t))
    for m in ms:
        for i,c in enumerate((-1,-.35,.4,1)):
            f=hz(m+c*det); ph=rng.random()*2*np.pi; s=sum(np.sin(2*np.pi*f*k*t+ph*k)/k**1.35 for k in range(1,14) if f*k<9000); w=.5+.42*c; L+=s*np.sqrt(1-w); R+=s*np.sqrt(w)
    e=np.clip(t/a,0,1)**1.5*np.clip((d-t)/r,0,1)**1.5; k=np.linspace(0,1,len(t)); o=[]
    for s in(L,R): o.append(((1-k)*lp(s,cut[0],2)+k*lp(s,cut[1],2))*e)
    o=np.array(o); return o/np.abs(o).max()*.8
def bass(m,d=.42,v=1.):
    f=hz(m); t=T(d+.08); e=np.minimum(1,t/.004)*np.exp(-t/(.55*d+.12))*np.clip((d+.08-t)/.08,0,1); y=np.sin(2*np.pi*f*t)+.38*np.sin(4*np.pi*f*t)*np.exp(-t/.14)+.16*np.sin(6*np.pi*f*t)*np.exp(-t/.07); y=np.tanh(1.5*y*e)/1.2; c=bp(noise(.012),500,1800)*np.exp(-T(.012)/.003); y[:len(c)]+=.12*c; return fade(y,.0008,.02)*.85*v
# ---- drums
def kick(v=1.,f0=49.,d=.34,click=.35):
    t=T(d); ph=2*np.pi*(f0*t+(118-f0)*.021*(1-np.exp(-t/.021))+140*.0035*(1-np.exp(-t/.0035))); y=np.sin(ph)*np.exp(-t/.115); n=lp(noise(.02),2400)*np.exp(-T(.02)/.0032); y[:len(n)]+=click*n; return fade(np.tanh(1.35*y),.0006,.05)*.9*v
def doum(v=1.,f=69.3,d=.42): t=T(d); y=np.sin(2*np.pi*(f*t+28*.018*(1-np.exp(-t/.018))))*np.exp(-t/.15)+.3*np.sin(2*np.pi*f*1.59*t)*np.exp(-t/.06); n=bp(noise(.03),200,1600)*np.exp(-T(.03)/.005); y[:len(n)]+=.35*n; return fade(y,.0008,.05)*.8*v
def tek(v=1.,d=.16): t=T(d); y=bp(noise(d),1700,6800)*np.exp(-t/.018)*.5+.35*np.sin(2*np.pi*1109*t)*np.exp(-t/.022)+.2*np.sin(2*np.pi*1865*t)*np.exp(-t/.012); return fade(norm(y),.0006,.03)*.7*v
# ---- paper: many tiny buckles, each a short burst
def crackle(d,dens,lo=1800,hi=9000,grain=.0016,shape=2.2):
    n=int(d*SR); t=np.arange(n)/SR; r=np.array([dens(q) for q in np.linspace(0,1,200)]); r=np.interp(np.linspace(0,1,n),np.linspace(0,1,200),r); hit=rng.random(n)<r/SR; x=np.zeros(n); k=hit.sum(); x[hit]=rng.choice([-1,1],k)*rng.pareto(shape,k).clip(0,6); g=noise(grain*6)*np.exp(-T(grain*6)/grain); return bp(fftconvolve(x,g)[:n],lo,hi)
def snap(v=1.,d=.22): # a sheet snapped flat
    y=np.zeros(int(d*SR))
    for o,a in((0,.55),(.008,.75),(.019,1.)): m=len(y)-int(o*SR); y[-m:]+=a*bp(noise(m/SR),1100,5200)[:m]*np.exp(-np.arange(m)/SR/(.007 if a<1 else .034))
    y+=.35*np.sin(2*np.pi*330*T(d))*np.exp(-T(d)/.012); return fade(norm(y),.0005,.05)*.8*v
def rustle(v=1.,d=.07): t=T(d); y=(hp(noise(d),5200)*.5+crackle(d,lambda q:2600,3500,12000)*.5)*np.sin(np.pi*np.clip(t/d,0,1))**1.4; return fade(norm(y),.004,.02)*.5*v
def tear(d,v=1.): y=crackle(d,lambda q:900+3800*q,1500,8500)+.25*bp(noise(d),2200,7000); t=T(d); return fade(norm(y*np.clip(t/(.35*d),0,1)*np.clip((d-t)/(.3*d),0,1)),.004,.05)*.7*v
def riffle(d,n,v=1.): # a stack of sheets let go, quicker and quicker
    y=np.zeros(int((d+.1)*SR))
    for i in range(n): t=d*(i/n)**.75; s=bp(noise(.03),1500+1500*i/n,6500)*np.exp(-T(.03)/.004)*(.4+.6*i/n); a=int(t*SR); y[a:a+len(s)]+=s
    return fade(norm(y),.001,.03)*.7*v
def flick(v=1.): d=.12; t=T(d); y=bp(noise(d),900,7000)*np.exp(-((t-.035)/.018)**2)+.8*crackle(d,lambda q:1500*(1-q),1500,9000)*np.exp(-t/.05); return fade(norm(y),.003,.03)*.6*v
def air(d,f=(300,2400,500),peak=.6,q=.9,v=1.): # moving air, stereo, its colour goes f0 -> f1 -> f2
    n=int(d*SR); t=np.linspace(0,1,n); o=[]; fc=np.interp(t,[0,peak,1],f); B=[bp(rng.standard_normal((2,n))[i],150*2**k*.8,150*2**k*1.25,1) for i in(0,1) for k in range(7)]; e=np.where(t<peak,(t/peak)**2.2,((1-t)/(1-peak))**1.6)
    for i in(0,1):
        y=np.zeros(n)
        for k in range(7): y+=B[i*7+k]*np.exp(-.5*(np.log2(fc/(150*2**k))/q)**2)
        o.append(y*e)
    o=np.array(o); return o/np.abs(o).max()*.6*v
def tuned_air(ms,d,peak=.75,v=1.): # wind that sings the chord
    n=int(d*SR); t=np.linspace(0,1,n); e=np.where(t<peak,(t/peak)**2.6,((1-t)/(1-peak))**1.8); o=[]
    for i in(0,1):
        w=rng.standard_normal(n); y=.10*bp(w,400,5000)
        for m in ms: f=hz(m); y+=bp(w,f*.985,f*1.015,1)*3.2
        o.append(y*e)
    o=np.array(o); return o/np.abs(o).max()*.7*v
# ---- keyboard
def key_down(v=1.,deep=1.): d=.16; t=T(d); y=.55*bp(noise(d),1800,6500)*np.exp(-t/.0022); o=int(.011*SR); n=len(t)-o; tt=t[:n]; y[o:]+=np.sin(2*np.pi*139*tt)*np.exp(-tt/.024)*.9*deep+np.sin(2*np.pi*277*tt)*np.exp(-tt/.012)*.5+.6*bp(noise(n/SR+1e-6)[:n],500,3000)*np.exp(-tt/.0045); return fade(norm(y),.0004,.03)*.8*v
def key_up(v=1.): d=.11; t=T(d); y=.6*bp(noise(d),2400,8000)*np.exp(-t/.0026)+.45*np.sin(2*np.pi*415*t)*np.exp(-t/.010); o=int(.017*SR); n=len(t)-o; y[o:]+=.35*bp(noise(d),1500,6000)[:n]*np.exp(-t[:n]/.003); return fade(norm(y),.0004,.03)*.5*v
def tick(v=1.): d=.035; t=T(d); f=rng.uniform(2300,3300); y=bp(noise(d),f*.7,f*1.5)*np.exp(-t/.0025)+.25*np.sin(2*np.pi*554.4*t)*np.exp(-t/.007); return fade(norm(y),.0004,.01)*.5*v
# ---- space
def ir(d,rt,lo=200,hi=7000,pre=.012,er=()):
    n=int(d*SR); t=np.arange(n)/SR; o=[]
    for c in(0,1):
        y=np.zeros(n)
        for a,b,k in((lo,700,1.15),(700,2500,1.),(2500,hi,.62)): y+=bp(rng.standard_normal(n),a,b)*np.exp(-6.9*t/(rt*k))
        y*=np.clip(t/.008,0,1); p=np.zeros(n+int(pre*SR)); p[int(pre*SR):]=y; p=p[:n]
        for q,(dt,g) in enumerate(er): p[int((dt+.0013*c*(1 if q%2 else -1))*SR)]+=g*np.sqrt((p**2).sum())*.35
        H=np.abs(np.fft.rfft(p,1<<18)); fr=np.fft.rfftfreq(1<<18,1/SR); o.append(p/np.sqrt((H[(fr>300)&(fr<3000)]**2).mean()))
    return np.array(o)
