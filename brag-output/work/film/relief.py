"""Muse stills -> talking reliefs: flow-morphed mouth frames, height field, normals."""
import cv2, numpy as np, torch, sys
from transformers import AutoImageProcessor, AutoModelForDepthEstimation
M=sys.argv[1]; O=sys.argv[2]; SZ=1024
torch.set_num_threads(2)
name="depth-anything/Depth-Anything-V2-Small-hf"
proc=AutoImageProcessor.from_pretrained(name); net=AutoModelForDepthEstimation.from_pretrained(name).eval()
def depth(g):
    out=0
    for s in (518,1036):
        x=cv2.resize(cv2.cvtColor(g,cv2.COLOR_GRAY2RGB),(s,s),interpolation=cv2.INTER_AREA).astype(np.float32)/255
        x=(x-np.array([.485,.456,.406],np.float32))/np.array([.229,.224,.225],np.float32)
        with torch.no_grad(): d=net(torch.from_numpy(x.transpose(2,0,1))[None]).predicted_depth[0].numpy()
        d=(d-np.percentile(d,1))/(np.percentile(d,99.5)-np.percentile(d,1)); out=out+cv2.resize(d,(SZ,SZ),interpolation=cv2.INTER_CUBIC)*(.45 if s==518 else .55)
    return np.clip(out,0,1.1)
def load(n): return cv2.resize(cv2.imread(f"{M}/{n}.jpg",0),(SZ,SZ),interpolation=cv2.INTER_AREA)
dis=cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM); dis.setFinestScale(0)
yy,xx=np.mgrid[0:SZ,0:SZ].astype(np.float32)
def warp(i,f,k): return cv2.remap(i,xx+f[...,0]*k,yy+f[...,1]*k,cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE)
def between(a,b,n):
    fab=dis.calc(a,b,None); fba=dis.calc(b,a,None)
    fab=cv2.GaussianBlur(fab,(0,0),3); fba=cv2.GaussianBlur(fba,(0,0),3); r=[]
    for j in range(n):
        t=j/n; A=warp(a.astype(np.float32),fab,-t); B=warp(b.astype(np.float32),fba,-(1-t)); r.append(np.clip(A*(1-t)+B*t,0,255))
    return r
sets={'en':['ec1','r1','eo1'],'fr':['fc1','r3'],'ar':['ac1','r4'],'ear':['r7']}
for k,ns in sets.items():
    im=[load(n) for n in ns]; fr=[]
    if len(im)==3: fr=between(im[0],im[1],3)+between(im[1],im[2],3)+[im[2].astype(np.float32)]
    elif len(im)==2: fr=between(im[0],im[1],6)+[im[1].astype(np.float32)]
    else: fr=[im[0].astype(np.float32)]
    # even the wall out: divide by a smooth fit of the background so plain wall = 1
    base=fr[0]; m=np.ones((SZ,SZ),bool); b=int(SZ*.03); edge=np.zeros_like(m); edge[:b]=edge[-b:]=True; edge[:,:b]=edge[:,-b:]=True
    A=np.c_[np.ones(edge.sum()),xx[edge]/SZ,yy[edge]/SZ,(xx[edge]/SZ)**2,(yy[edge]/SZ)**2]; c,*_=np.linalg.lstsq(A,base[edge],rcond=None)
    wall=c[0]+c[1]*xx/SZ+c[2]*yy/SZ+c[3]*(xx/SZ)**2+c[4]*(yy/SZ)**2
    flat=lambda d:(lambda c:np.clip((d-(c[0]+c[1]*xx/SZ+c[2]*yy/SZ)-.03)/max(1e-3,1-(c[0]+c[1]*.5+c[2]*.5)-.03),0,1.1))(np.linalg.lstsq(np.c_[np.ones(edge.sum()),xx[edge]/SZ,yy[edge]/SZ],np.minimum(d[edge],np.percentile(d[edge],60)),rcond=None)[0])
    ds=[flat(depth(f.astype(np.uint8))) for f in (fr if len(fr)<3 else [fr[0],fr[len(fr)//2],fr[-1]])]
    full=[]
    for j in range(len(fr)):
        t=j/max(1,len(fr)-1)*(len(ds)-1); i=min(int(t),max(0,len(ds)-2)); u=t-i; d=ds[i]*(1-u)+ds[min(i+1,len(ds)-1)]*u
        lum=np.clip(fr[j]/wall,0,1.35).astype(np.float32); full.append((lum,d.astype(np.float32)))
    for j,(lum,d) in enumerate(full):
        # fine relief from the paper strips themselves
        det=lum-cv2.GaussianBlur(lum,(0,0),9); h=cv2.GaussianBlur(d,(0,0),1.2)+det*.035
        gx=cv2.Sobel(h,cv2.CV_32F,1,0,ksize=3)/8*SZ; gy=cv2.Sobel(h,cv2.CV_32F,0,1,ksize=3)/8*SZ
        n=np.dstack([-gx*.22,gy*.22,np.ones_like(gx)]); n/=np.linalg.norm(n,axis=2,keepdims=True)
        out=np.dstack([np.clip(lum/1.35*255,0,255),np.clip(d/1.1*255,0,255),(n[...,0]*.5+.5)*255,(n[...,1]*.5+.5)*255]).astype(np.uint8)
        out.tofile(f"{O}/{k}{j}.rgba")
        if j in (0,len(full)//2,len(full)-1): cv2.imwrite(f"{O}/{k}{j}_v.jpg",np.hstack([out[...,i] for i in range(4)]))
    print(k,len(full),flush=True)
