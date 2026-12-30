"""The whole sound of the film on one clock: 120 beats a minute, D flat, first downbeat on the first key press."""
import json, os, sys, subprocess, tempfile, numpy as np, soundfile as sf
OUT=os.path.dirname(os.path.abspath(__file__))+'/'; sys.path.insert(0,OUT); from synth import *
F=OUT+'../film/'; TMP=tempfile.mkdtemp()
TL=json.load(open(F+'timeline.json')); SY=json.load(open(OUT+'syl.json')); DUR=24.5; NN=int((DUR+3)*SR); seg=TL['segs']; PW,LIFT,LOGO=(TL['beats'][k] for k in('pw','lift','logo'))
B={k:np.zeros((2,NN)) for k in('drums','bass','keys','mel','pad','fx')}; RV={k:np.zeros((2,NN)) for k in('room','hall')}
def put(bus,y,t,g=1.,pan=0.,room=0.,hall=0.):
    y=np.atleast_2d(y); i=int(round(t*SR)); 
    if i<0: y=y[:,-i:]; i=0
    a=(pan+1)*np.pi/4; st=np.array([y[0]*np.cos(a)*1.414,y[0]*np.sin(a)*1.414]) if len(y)==1 else y; m=min(st.shape[1],NN-i); st=st[:,:m]*g; B[bus][:,i:i+m]+=st
    if room: RV['room'][:,i:i+m]+=st*room
    if hall: RV['hall'][:,i:i+m]+=st*hall
db=lambda d:10**(d/20); BEAT=.5; hum=lambda s=.004:rng.normal(0,s)
# ---------- harmony: (from, to, bass note, voicing)
CH=[(.5,2.5,37,[53,56,60,63]),(2.5,4.5,34,[53,56,60,61]),(4.5,5.5,30,[53,56,58,61]),(5.5,7.5,39,[54,58,61,65]),(7.5,8.5,32,[54,58,61,63]),(8.5,10.5,34,[56,60,61,65]),(10.5,11.5,30,[53,58,60,65]),(11.5,12.5,32,[54,58,61,66]),
    (12.5,14.5,25,[49,56,63]),(14.5,16.6,30,[49,58,65]),(18.5,19.5,39,[54,58,61,65]),(19.5,20.44,32,[54,58,61,66]),(20.5,22.5,37,[53,58,60,63,68]),(22.5,23.5,30,[53,56,58,61,68]),(23.5,25.5,37,[53,56,60,63,68])]
chord=lambda t:next((c for c in CH if c[0]-1e-6<=t<c[1]),CH[0])
SC=np.array([1,3,5,6,8,10,0])                                   # D flat major
def snapn(m,sc=SC): c=np.arange(24,110); c=c[np.isin(c%12,sc%12)]; return int(c[np.argmin(np.abs(c-m))])
# ---------- 0. before the key: a held breath
put('pad',pad([49,56,63,68],1.0,(300,2600),.42,.45),-.5,db(-15),hall=.25)
put('mel',kalimba(68,.45),.25,db(-13),-.2,hall=.3); put('mel',kalimba(70,.5),.375,db(-12),.2,hall=.3)
# ---------- the melody is the speech itself: each syllable, at its own moment, at its own pitch
def line(k,wide,up,inst,g,pull=.35,spread=.35,hall=.18,room=.1,sc=SC,vmin=.45):
    S=[q for q in SY[k]]; f=[69+12*np.log2(q['f']/440) if q['f'] else None for q in S]; mid=np.median([v for v in f if v]); last=mid; o=[]
    for i,(q,v) in enumerate(zip(S,f)):
        v=last if v is None else v; last=v; n=snapn(mid+(v-mid)*wide+up,sc); g16=round((q['t']-.5)/.125)*.125+.5; t=q['t']+(g16-q['t'])*pull; o.append((t,n,max(vmin,q['v']))); put('mel',inst(n,max(vmin,q['v'])),t,g,spread*(-1)**i*(.4+.6*rng.random()),room,hall)
    return o
penta=np.array([1,3,5,8,10])
L0=line(0,1.7,24,kalimba,db(-19),sc=penta); L1=line(1,1.5,24,kalimba,db(-19),sc=penta); L2=line(2,1.0,12,lambda n,v:nylon(n,v,1.4),db(-12),sc=SC,hall=.22); L3=line(3,.8,12,lambda n,v:kalimba(n,v*.9,2.6),db(-20),sc=penta,hall=.6,room=0)
# ---------- groove
def bar_en(t0,n,full=1.):
    for i in range(n):
        t=t0+i*BEAT; b=round((t-.5)/BEAT)%4
        if b in(0,2): put('drums',kick(.95 if b==0 else .8),t,db(-6.5)*full,room=.05)
        if b==2: put('drums',kick(.5),t+.375,db(-9)*full)
        if b in(1,3): put('drums',snap(.9),t,db(-14)*full,.12,room=.22)
        for s in range(4): put('drums',rustle([.5,.25,.8,.3][s]*(.85+.3*rng.random())),t+s*.125+(.012 if s%2 else 0)-.03,db(-19)*full,[-.45,.45,-.3,.55][s],room=.1)
bar_en(.5,8); bar_en(5.5,4,1.08)
put('drums',kick(.9),4.5,db(-7)); put('drums',snap(1.),5.0,db(-13),.1,room=.3); put('drums',kick(.6),5.25,db(-9)); put('drums',riffle(.22,9,.8),5.28,db(-20),-.3,room=.2)
for t0 in(7.5,): 
    put('drums',kick(.95),t0,db(-6.5)); put('drums',snap(.9),t0+.5,db(-14),.1,room=.25)
    for i in range(8): put('drums',tek(.35+.08*i),t0+.5+i*.0625,db(-22),-.5+.14*i,room=.2)
# Arabic bar: maqsum on paper, dum tek . tek dum . tek .
for b0,n in((8.5,8),(10.5,4)):
    for i in range(n):
        t=b0+i*.25; k='DT-TD-T-'[i]
        if k=='D': put('drums',doum(1. if i==0 else .85),t,db(-5.5),-.05,room=.12); put('drums',kick(.5,46),t,db(-11))
        if k=='T': put('drums',tek(.9),t,db(-12.5),.2,room=.25)
        for o,v in((0,.25),(.125,.45)): put('drums',rustle(v),t+o-.03,db(-20),(-1)**i*.45,room=.1)
        if k=='-': put('drums',tek(.32),t+.125,db(-15),-.35,room=.25)
put('drums',doum(.9),11.5,db(-6.5),room=.2)
def bassline(p,v=1.):
    for t,n,d in p: put('bass',bass(n,d,v),t+hum(.002),db(-7.5))
for t0,t1,r,_ in CH[:8]:
    if t0>=8.5: continue
    pat=[(0,0,.30),(.375,0,.10),(.75,12,.16),(1.0,0,.26),(1.375,7,.12),(1.625,12,.10),(1.75,10,.16)]; r2=r if r>=32 else r+12 if r<30 else r
    bassline([(t0+a,(r2+o if o!=10 else snapn(r2+9)),d) for a,o,d in pat if t0+a<t1-.05])
bassline([(8.5,34,.4),(9.5,34,.22),(9.75,41,.18),(10.25,37,.2),(10.5,30,.4),(11.0,37,.2),(11.5,32,.55)])
# keys: soft stabs off the beat, then held where the ribbon turns
def stab(t,d,v=.55,g=-16,wide=.4): 
    c=chord(t)[3]
    for i,m in enumerate(c): put('keys',ep(m+(12 if m<56 else 0),v,d+.5,.35+.3*d),t+i*.004,db(g),wide*(i/(len(c)-1)*2-1),hall=.18,room=.1)
for t in(.5,1.25,1.75,2.5,3.25,3.75,4.5,5.5,6.25,6.75,7.5): stab(t,.5 if t in(.5,2.5,4.5,5.5,7.5) else .16,.6 if t in(.5,2.5,4.5,5.5,7.5) else .4)
for t in(8.5,10.5,11.5): stab(t,1.2,.45,-17)
# pads: air under each world
for c,g,cut in((CH[0],-23,(500,800)),(CH[1],-22,(700,900)),(CH[2],-20,(900,1300)),(CH[3],-21,(700,1100)),(CH[4],-17,(900,3200)),(CH[5],-22,(600,800)),(CH[6],-21,(800,1200)),(CH[7],-16,(1000,3600))): put('pad',pad([c[2]+12,*c[3]],c[1]-c[0]+.25,cut,.18,.3),c[0]-.05,db(g),hall=.25)
# ---------- keys pressed and released, colour let loose
def press(t,v=1.,pan=0.): put('fx',key_down(v),t,db(-8.5),pan,room=.25)
def release(t,v=1.,pan=0.): put('fx',key_up(v),t,db(-11),pan,room=.25)
press(.5,1.,-.15); press(5.42,.7,.2); press(5.5,1.,-.05); press(8.42,.7,.15); press(8.5,1.,-.1); press(12.5,1.,0)
for g in seg: release(g['release'],1.,.05)
release(7.54,.7,.2); release(11.04,.7,.2)
for t,ms in((5.5,[51,58,66,73]),(8.5,[46,61,65,72])): put('fx',tuned_air(ms,1.0,.22),t-.02,db(-15),hall=.4); put('fx',air(.9,(500,3800,700),.28),t-.04,db(-19)); put('fx',kick(1.,38,.6,.1),t,db(-9),hall=.12)
for g in seg[:3]: # the ragged edge snaps flat, end to end, as the preview becomes the text
    t=g['release']+.02; put('fx',riffle(.30,16),t,db(-19),0,room=.25); put('fx',snap(.9),t+.33,db(-17),.3 if g['lang']!='ar' else -.3,room=.35)
    for i,m in enumerate((73,80,85)): put('mel',marimba(m,.5),t+.08+i*.10,db(-17),-.3+.3*i,hall=.4)
put('fx',riffle(.30,16),16.52,db(-21),0,room=.2); put('fx',snap(.8),16.85,db(-20),.3,room=.35)
# the camera goes round
put('fx',air(1.25,(260,1500,350),.5),7.45,db(-20),hall=.2); put('fx',air(1.6,(240,1300,300),.5),10.98,db(-20),hall=.2)
put('fx',tuned_air([56,63,68,75],1.1,.93),7.45,db(-17),hall=.2)
# paper cut by the voice: a whisper of tearing that follows its loudness
env=np.interp(np.arange(NN)/SR,np.arange(len(TL['env']))/100,TL['env'],right=0); w=crackle(NN/SR,lambda q:5200,3200,12000); w=norm(w[:NN],1.)*env**1.5; put('fx',np.array([np.roll(w,37),w]),.03,db(-25))
# ---------- lights out
put('fx',tuned_air([32,44,56,68,75],1.35,.92),11.2,db(-14),hall=.25)
t=Tt=np.arange(int(1.6*SR))/SR; f=34.65+75*np.exp(-t/.10); boom=np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t/.5); put('fx',fade(np.tanh(1.4*boom),.001,.2),12.5,db(-6.5),hall=.10); put('fx',air(1.2,(3500,500,160),.10),12.48,db(-17),hall=.5)
put('pad',pad([37,49,56,63],2.3,(420,520),.5,.5,.05),12.5,db(-18),hall=.5); put('pad',pad([42,49,58,65],2.4,(420,700),.5,.6,.05),14.5,db(-18),hall=.5)
for a,v in((12.5,.0),(13.5,.55),(13.75,.35),(14.5,.7),(15.5,.0),(16.5,.35)): 
    if v: put('drums',kick(v,41.2,.4,.08),a,db(-8.5),hall=.08)
# strings cut, cloud down, cloud over
CUT=15.12; HIT=CUT+np.sqrt(2*3.43/19); FLAT=HIT+.555
for a,m,p in((0,80,-.2),(.035,85,.25)): y=nylon(m,.9,.35)*np.exp(-T(.35)/.05); put('fx',y,CUT+a,db(-14),p,hall=.5); put('fx',tick(1.),CUT+a,db(-13),p,room=.2)
put('fx',air(.62,(900,500,250),.9),CUT,db(-21)); y=kick(1.,34.65,.7,.25); y=np.r_[y,np.zeros(int(.1*SR))]; put('fx',y,HIT,db(-5.5),-.15,hall=.2,room=.2); put('fx',snap(1.),HIT+.004,db(-15),-.15,room=.5,hall=.2); put('fx',flick(.9),FLAT-.02,db(-14),-.35,room=.4); put('fx',doum(.6,52),FLAT,db(-12),-.35,room=.4)
# ---------- the password: everything stops, one polite refusal
put('fx',air(.7,(300,1200,400),.6),16.1,db(-23),.3,room=.2); put('fx',flick(.8),16.42,db(-18),.3,room=.35)
press(PW,1.,0.); 
for t,m in((17.5,65),(17.75,61)): put('mel',marimba(m,1.),t,db(-10),.15,room=.45); put('mel',marimba(m-12,.8),t,db(-13),.15,room=.3); put('fx',tek(.5),t,db(-19),.15,room=.3)
put('fx',flick(.7),17.44,db(-17),.35,room=.4); release(LIFT-.35,1.)
# ---------- everything said so far, folded into one word
put('fx',air(.8,(300,2600,900),.45),18.68,db(-17),hall=.2)
ALL=[n for _,n,_ in L0]+[n for _,n,_ in L1]+[n+12 for _,n,_ in L2]+[n for _,n,_ in L3]
tt=18.5; i=0; st=.125
while tt<20.40:
    st=.125 if tt<19.4999 else .0625; k=(tt-18.5)/2; c=chord(tt)[3]; n=ALL[(i*3)%len(ALL)]; ch=[m+12*o for m in c for o in(0,1,2)]; tgt=62+22*k+(n-73)*.5; n=min(ch,key=lambda m:abs(m-tgt)+(2.5 if i and m==prev else 0)); prev=n; put('mel',kalimba(n,.45+.5*k,1.2),tt,db(-18+4.5*k),.6*np.sin(i*1.9),hall=.25); 
    if i%2==0: put('mel',marimba(n-12,.5+.4*k),tt,db(-20+4*k),-.4*np.sin(i*1.9),room=.2)
    i+=1; tt+=st
put('fx',riffle(1.62,96),18.80,db(-15.5),0,room=.25); put('fx',tuned_air([56,63,68,75,80],1.75,.96),18.70,db(-10.5),hall=.15); put('fx',air(1.7,(250,6000,6000),.97),18.76,db(-16))
for a in(18.5,19.0,19.5,19.75,20.0,20.125,20.25): put('drums',kick(.6+.2*(a-18.5)/2),a,db(-8.5))
for j in range(12): put('drums',tek(.3+.05*j),19.5+j*.0625*1.0+.0,db(-22+j*.6),(-1)**j*.4,room=.25)
for a,m in((19.625,73),(19.875,77),(20.0,80),(20.25,85)): put('mel',marimba(m,.9),a,db(-13),0,hall=.35); put('fx',flick(.9),a-.03,db(-17),(20-a),room=.3)   # k, r, a, h
bassline([(18.5,39,.4),(19.0,39,.12),(19.25,39,.12),(19.5,32,.35),(19.75,32,.1),(20.0,32,.1),(20.125,32,.08),(20.25,32,.1)])
put('fx',kick(1.,43,.5,.1),19.25,db(-10)); put('pad',pad([51,58,61,66],1.1,(500,1800),.3,.2),18.45,db(-17),hall=.2); put('pad',pad([44,54,58,61,66],1.0,(1500,5000),.1,.06),19.45,db(-14.5),hall=.2)
# ---------- hark
put('fx',boom*np.exp(-T(1.6)/.6),LOGO,db(-8),hall=.05); put('fx',air(2.2,(7000,3000,900),.02),LOGO-.03,db(-17),hall=.5); put('fx',snap(1.),LOGO,db(-12),0,room=.5,hall=.4)
for i,m in enumerate([49,56,61,65,68,72,75,80]): put('keys',ep(m,.85,3.2,1.5),LOGO+i*.006,db(-15),-.5+i/7,hall=.35)
for i,m in enumerate([73,80,85,89,92]): put('mel',kalimba(m,.9,2.6),LOGO+i*.03,db(-15),-.5+i*.25,hall=.5)
put('pad',pad([49,56,61,65,72,75],2.3,(3200,1300),.02,.5),LOGO,db(-13),hall=.35); put('pad',pad([42,54,61,65,68,73],1.2,(1300,1500),.15,.3),22.45,db(-15.5),hall=.35); put('pad',pad([49,56,61,65,68,75],2.0,(1500,700),.12,1.5),23.45,db(-15.5),hall=.4)
put('fx',np.array([fade(norm(crackle(1.5,lambda q:2600*(1-q)**2,2500,13000))),fade(norm(crackle(1.5,lambda q:2600*(1-q)**2,2500,13000)))]),20.5,db(-17),hall=.3)
for i in range(16): put('drums',rustle(.55 if i%2 else .8,.06),20.5+i*.125-.025,db(-15),(-1)**i*.5,room=.1)
bar_en(20.5,4,1.05); put('drums',kick(.95),22.5,db(-6.5)); put('drums',snap(.9),23.0,db(-14),.1,room=.4); put('drums',kick(.6),23.25,db(-9)); put('drums',kick(.9),23.5,db(-7),hall=.06)
bassline([(20.5,37,.34),(20.875,37,.1),(21.25,49,.16),(21.5,37,.26),(21.875,44,.12),(22.125,49,.1),(22.25,46,.16),(22.5,30,.6),(23.25,32,.18),(23.5,37,1.0)])
for t in(21.25,21.75,22.5,23.5): stab(t,.16 if t<22 else 1.0,.45,-15.5)
# the hook of the film once more, on its own: "words land where your cursor is"
hook=[(21.0,80),(21.125,82),(21.375,77),(21.625,80),(21.75,85),(22.0,82),(22.25,80),(22.5,77),(22.75,80),(23.0,82),(23.25,80),(23.5,85)]
for i,(t,n) in enumerate(hook): put('mel',kalimba(n,.75,2.2),t+hum(.003),db(-12.5),.35*(-1)**i,hall=.35); put('mel',marimba(n-12,.5),t,db(-17),-.2,room=.2)
# the caret writes on the floor
def inv(p): return (p/4)**(1/3) if p<.5 else 1-((1-p)*2)**(1/3)/2
put('fx',air(.4,(500,2500,900),.6),20.2,db(-24),.2); put('fx',tick(1.),20.56,db(-19),-.3)
for a,n in((LOGO+.10,25),(LOGO+1.0,22)):
    for j in range(n): put('fx',tick(.6+.4*rng.random()),a+.65*inv((j+.6)/n),db(-22),-.4+.8*j/n,room=.12)
put('fx',key_up(.8),24.02,db(-16),.2,room=.4)
# ---------- voices
v,_=sf.read(F+'voice.wav'); v=np.r_[v,np.zeros(NN-len(v))]; v=hp(v,75,2); v=v-.35*bp(v,220,420,1)+.38*bp(v,2600,5200,1)+.20*hp(v,8500,1)
def follow(x,a,r):
    h=48; e=np.abs(x[:len(x)//h*h]).reshape(-1,h).max(1); o=np.zeros(len(e)); y=0; ka,kr=np.exp(-h/SR/a),np.exp(-h/SR/r)
    for i,q in enumerate(e): k=ka if q>y else kr; y=k*y+(1-k)*q; o[i]=y
    return np.interp(np.arange(len(x)),np.arange(len(o))*h+h/2,o)
e=follow(v,.004,.09); thr=db(-24); v=v*np.where(e>thr,(e/thr)**(1/2.6-1),1.)          # even out
s=bp(v,5200,10500,2); es=follow(s,.001,.04); tS=np.percentile(es[es>1e-3],88)*.8; v=v-s*(1-np.where(es>tS,(tS/es)**.7,1.)) # soften s
v*=db(-17.5)/np.sqrt((v[np.abs(v)>.01]**2).mean())
VO=np.array([v,v]); near=np.clip((np.arange(NN)/SR-12.3)/.3,0,1)
RV['room']+=VO*(.10*(1-near)+.03*near); RV['hall']+=VO*(.035*(1-near)+.085*near)
# ---------- mix
IR={'room':ir(.7,.42,220,6500,.006,((.011,.5),(.019,.4),(.027,.3))),'hall':ir(3.0,2.3,260,6000,.022)}
wet=sum(np.array([fftconvolve(RV[k][c],IR[k][c])[:NN] for c in(0,1)])*g for k,g in(('room',.9),('hall',.85)))
ev=follow(v,.02,.28); duck=lambda d:1-(1-db(-d))*np.clip((ev/db(-20)),0,1)**.8
Bm={k:B[k] for k in B}
wide=lambda x,k:np.array([(x[0]+x[1])/2+k*(x[0]-x[1])/2,(x[0]+x[1])/2-k*(x[0]-x[1])/2])
for k,q in(('keys',1.7),('pad',1.8),('mel',1.6),('drums',1.35)): Bm[k]=wide(Bm[k],q)
Bm['drums']=np.array([c+.9*hp(c,4200,1) for c in Bm['drums']]); Bm['mel']=np.array([c+.5*hp(c,3000,1) for c in Bm['mel']]); Bm['keys']=np.array([c+.6*hp(c,2500,1) for c in Bm['keys']])
mus=Bm['drums']*duck(4.5)*db(-.5)+Bm['bass']*duck(5)*db(-3)+Bm['keys']*duck(9)*db(-1.5)+Bm['pad']*duck(8)*db(-1)+Bm['mel']*duck(5)*db(-1)
def carve(x,g): return np.array([c-bp(c,900,3600,1)*g for c in x])       # leave the consonants their place
mus=mus*1.0; mus=mus-(np.array([bp(c,900,3600,1) for c in mus])*(.38*np.clip(ev/db(-20),0,1)))
mix=mus+Bm['fx']*duck(3)+wet*duck(4)+VO
STEMS=dict(music=mus,fx=Bm['fx'],wet=wet,voice=VO)
def lufs(x): sf.write(TMP+'/l.wav',x.T,SR); r=subprocess.run(['ffmpeg','-hide_banner','-i',TMP+'/l.wav','-af','ebur128=peak=true','-f','null','-'],capture_output=True,text=True).stderr.split('Summary')[-1]; g=lambda k:float(r.split(k)[1].split()[0]); return g('I:'),g('Peak:')
mix=mix[:,:int(DUR*SR)]; mix=np.array([hp(c,28) for c in mix]); n=int(.35*SR); mix[:,:240]*=np.linspace(0,1,240); mix[:,-n:]*=np.cos(np.linspace(0,np.pi/2,n))**1.2
def master(x,target=-14.,ceil=db(-1.3)):
    g=db(target-lufs(x)[0])
    for _ in range(4):
        y=x*g; pk=np.abs(y).max(0); la=int(.004*SR); from_=np.lib.stride_tricks.sliding_window_view(np.r_[pk,np.zeros(la)],la+1).max(1); need=np.minimum(1,ceil*.98/np.maximum(from_,1e-9))
        gr=np.zeros(len(need)); cur=1.; kr=np.exp(-1/SR/.09)
        for i,q in enumerate(need): cur=q if q<cur else 1-(1-cur)*kr if 1-(1-cur)*kr<q else q; gr[i]=cur
        w=np.hanning(la+2)[1:-1]; w/=w.sum(); gr=np.convolve(np.r_[np.ones(la-1)*gr[0],gr],w,'valid')[:len(pk)]; y=y*gr; l,p=lufs(y); g*=db(target-l)
        if abs(l-target)<.15: break
    print('master: %.1f LUFS, true peak %.1f dB, most limiting %.1f dB'%(l,p,20*np.log10(gr.min()))); return y
y=master(mix); sf.write(OUT+'score.wav',y.T,SR,subtype='PCM_24')
for k,x in STEMS.items(): sf.write(OUT+f'stem_{k}.wav',x[:,:int(DUR*SR)].T,SR)
KW=np.array([[1.53512485958697,-2.69169618940638,1.19839281085285,1,-1.69065929318241,.73248077421585],[1,-2,1,1,-1.99004745483398,.99007225036621]])
def kl(x,a,b): y=sosfilt(KW,x[:,int(a*SR):int(b*SR)],axis=1); return -.691+10*np.log10((y**2).mean(1).sum()+1e-9)
def mid(x,a,b): return 10*np.log10(sum((bp(c,400,4000)[int(a*SR):int(b*SR)]**2).mean() for c in x)+1e-12)
bed=mus+Bm['fx']*duck(3)+wet*duck(4)
print('section       LUFS: voice  bed    drums  bass   keys   pad    mel    fx     wet    final  | voice over bed, 0.4-4 kHz')
for n,a,b in (('intro',0,.5),('EN talk',.6,4.2),('turn1',4.5,5.5),('FR talk',5.5,7.2),('turn2',7.5,8.5),('AR talk',8.8,10.8),('turn3',11.2,12.5),('dark talk',12.7,16.5),('gag',17.0,18.4),('fold',18.5,20.45),('logo',20.5,22.5),('tail',22.5,24.4)): print(f'{n:12s}',*(f'{kl(x,a,b):6.1f}' for x in(VO,bed,B['drums'],B['bass'],B['keys'],B['pad'],B['mel'],B['fx'],wet,y)),f'| {mid(VO,a,b)-mid(bed,a,b):5.1f}')

bands=[(30,60),(60,120),(120,250),(250,500),(500,1000),(1000,2000),(2000,4000),(4000,8000),(8000,16000)]
print('octaves dB   ',*(f'{a:6d}' for a,_ in bands))
for n,a,b in (('EN talk',.6,4.2),('AR talk',8.8,10.8),('dark',12.7,16.5),('fold',18.5,20.45),('logo',20.5,22.5)): 
    o=[10*np.log10((filt(y[0],[p,q],'band',4)[int(a*SR):int(b*SR)]**2).mean()+1e-12) for p,q in bands]; print(f'{n:13s}',*(f'{v-max(o):6.1f}' for v in o))
c=np.corrcoef(y[0],y[1])[0,1]; print('stereo correlation %.2f'%c, 'first/last sample',y[0,0],y[0,-1])
