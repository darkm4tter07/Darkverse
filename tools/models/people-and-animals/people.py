# Builds public/models/people.glb: real human bodies (MakeHuman, CC0) dressed in clothes that are wrapped around the body.
import sys, json, struct, numpy as np, bpy, os
from scipy import ndimage as nd
from scipy.spatial import cKDTree, ConvexHull
from skimage.measure import marching_cubes
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from shape import *
PARTS=['skin','top','legs','accent','shoes','eyeWhites','eyes','lips','hairShort','hairLong','cap','moustache','gamchha','bag']; P={n:i for i,n in enumerate(PARTS)}
OPTIONAL={P[n] for n in('hairShort','hairLong','cap','moustache','gamchha','bag')}
h=.006; LO=np.array([-.64,-.30,-.03]); N=np.array([214,122,296])
GRID=LO+h*np.stack(np.meshgrid(*[np.arange(n) for n in N],indexing='ij'),-1)
def smooth(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def lerp(a,b,t): return a+(b-a)*t
def norm(v): return v/np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1e-12)
class Piece:  # a coloured sheet of triangles
    def __init__(s,v,f,part,w=None,shade=None,n=None,share=(1,.29,.105,.036),smallest='tiny'):
        s.v=np.asarray(v,float);s.f=np.asarray(f,int).reshape(-1,3);k=len(s.v)
        s.part=np.full(k,P[part]) if isinstance(part,str) else np.asarray(part); s.w=w; s.shade=np.ones(k) if shade is None else np.asarray(shade,float); s.n=normals(s.v,s.f) if n is None else n
        s.share=share; s.smallest=smallest
def normals(v,f):
    n=np.zeros_like(v);c=np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]])
    for i in range(3): np.add.at(n,f[:,i],c)
    return norm(n)
def compact(v,f,*rest):
    u,inv=np.unique(f,return_inverse=True); return (v[u],inv.reshape(-1,3))+tuple(r[u] for r in rest)
def clip(v,f,g):  # keeps the side where g > 0, cutting triangles exactly along g = 0
    v=list(map(np.array,v)); g=list(g); out=[]; seen={}
    def mid(a,b):
        k=(min(a,b),max(a,b))
        if k not in seen: t=g[a]/(g[a]-g[b]); v.append(v[a]+(v[b]-v[a])*t); g.append(0.); seen[k]=len(v)-1
        return seen[k]
    for t in f:
        s=[g[i]>0 for i in t]; c=sum(s)
        if c==3: out.append(tuple(t))
        elif c==1:
            i=s.index(True);a,b,d=t[i],t[(i+1)%3],t[(i+2)%3]; out.append((a,mid(a,b),mid(a,d)))
        elif c==2:
            i=s.index(False);a,b,d=t[i],t[(i+1)%3],t[(i+2)%3]; x,y=mid(a,b),mid(a,d); out+=[(x,b,d),(x,d,y)]
    return compact(np.array(v),np.array(out))
def decimate(v,f,count):
    if len(f)<=count: return v,f
    me=bpy.data.meshes.new('m');me.from_pydata(v.tolist(),[],f.tolist());ob=bpy.data.objects.new('m',me);bpy.context.collection.objects.link(ob);bpy.context.view_layer.objects.active=ob
    d=ob.modifiers.new('d','DECIMATE');d.ratio=count/len(f);d.use_collapse_triangulate=True
    e=ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); nv=np.empty(len(e.vertices)*3);e.vertices.foreach_get('co',nv)
    nf=np.array([p.vertices[:] for p in e.polygons]); bpy.data.objects.remove(ob); return nv.reshape(-1,3),nf
def biggest(v,f,atleast=.05):
    p=np.arange(len(v))
    def find(a):
        while p[a]!=a: p[a]=p[p[a]];a=p[a]
        return a
    for t in f: a,b,c=map(find,t);p[b]=a;p[find(c)]=a
    r=np.array([find(i) for i in range(len(v))]); fr=r[f[:,0]]; u,c=np.unique(fr,return_counts=True); return compact(v,f[np.isin(fr,u[c>atleast*len(f)])])
def field(occ): return h*(nd.distance_transform_edt(occ)-nd.distance_transform_edt(~occ))
def surface(fld,ease):
    v,f,_,_=marching_cubes(np.pad(nd.gaussian_filter(fld,1.2),1,constant_values=-1),-ease,spacing=(h,)*3); v=v+LO-h; f=f[:,::-1]
    n=normals(v,f); 
    if (np.einsum('ij,ij->i',n,v-v.mean(0))).mean()<0: f=f[:,::-1]
    return v,f
def rotation(a,b):
    a,b=norm(a),norm(b);c=np.cross(a,b);d=a@b;K=np.array([[0,-c[2],c[1]],[c[2],0,-c[0]],[-c[1],c[0],0]]);return np.eye(3)+K+K@K/(1+d)
def about(axis,ang):
    k=norm(np.array(axis,float));K=np.array([[0,-k[2],k[1]],[k[2],0,-k[0]],[-k[1],k[0],0]]);return np.eye(3)+np.sin(ang)*K+(1-np.cos(ang))*K@K
W0=body_weights(); BODY=ids('body'); inB=np.zeros(len(V0),bool); inB[BODY]=True
QUADS=[q for q in F if all(inB[i] for i in q)]; TRI=np.array([t for q in QUADS for t in ([q[:3],[q[0],q[2],q[3]]] if len(q)==4 else [q])])
LIPS=mask('mpfb_lips.jpg')
ARMW=W0[:,[B[b] for b in('armLeft','armRight','foreLeft','foreRight')]].sum(1)
TWIST=.12
def twist(q,k,a): c,s_=np.cos(a)[:,None],np.sin(a)[:,None]; return q*c+np.cross(k,q)*s_+k*(q@k)[:,None]*(1-c)
EARS=mask('mpfb_ears.jpg')
class Human:
    def __init__(s,woman):
        s.woman=woman; s.v,s.j=human(woman); s.j['head']=lerp(s.j['head'],np.array([0,s.j['head'][1]-.03,s.j['armLeft'][2]+.12]),.45)
        s.tree=cKDTree(s.v[BODY]); w=W0[BODY]; s.w=w
        # solid body on the grid, every cell knowing which bone it belongs to
        pts=[]; a,b,c=(s.v[TRI[:,i]] for i in range(3)); k=9
        for i in range(k+1):
            for q in range(k+1-i): pts.append(a+(b-a)*i/k+(c-a)*q/k)
        g=np.round((np.concatenate(pts)-LO)/h).astype(int); occ=np.zeros(N,bool); occ[tuple(g.T)]=True
        occ=nd.binary_fill_holes(nd.binary_closing(occ,iterations=2)); s.occ=occ
        cells=np.argwhere(occ); near=s.tree.query(LO+h*cells)[1]; own=np.zeros(N,int)-1; own[tuple(cells.T)]=w[near].argmax(1); s.own=own
        for n in BONES: pass
    def of(s,*b): return s.occ&np.isin(s.own,[B[x] for x in b])
    def weights(s,p,soft=6):
        d,i=s.tree.query(p,k=soft); k=1/(d+.004); return (s.w[i]*k[...,None]).sum(1)/k.sum(1)[:,None]
    def pose(s,p,w):  # from the arms-out stance of the base body to standing with arms and legs straight down
        q=p.copy()
        for side,sg in(('Left',-1),('Right',1)):
            S,E,HA=s.j['arm'+side],s.j['fore'+side],s.j['hand'+side]
            R=rotation(E-S,np.array([sg*.085,-.03,-1.])); E2=S+R@(E-S)
            R1=rotation(R@(HA-E),np.array([sg*.035,.15,-1.]))@R; down=norm(np.array([sg*.035,.15,-1.])); tw=smooth(.0,1.,np.clip(((p-E)@(HA-E))/((HA-E)@(HA-E)),0,1))*sg*TWIST
            wa,wf=w[:,B['arm'+side]],w[:,B['fore'+side]]
            q+=(((p-S)@R.T+S)-p)*wa[:,None]+((twist((p-E)@R1.T,down,tw)+E2)-p)*wf[:,None]
            T,K=s.j['thigh'+side],s.j['shin'+side]; FO=s.j['foot'+side]; r=rotation(FO-T,np.array([sg*.012,FO[1]-T[1],FO[2]-T[2]])); wt=w[:,B['thigh'+side]]+w[:,B['shin'+side]]
            q+=(((p-T)@r.T+T)-p)*wt[:,None]
        return q
    def joints(s):
        out=dict((k,s.j[k].copy()) for k in BONES)
        for side,sg in(('Left',-1),('Right',1)):
            S,E=s.j['arm'+side],s.j['fore'+side]; out['fore'+side]=S+rotation(E-S,np.array([sg*.085,-.03,-1.]))@(E-S)
            T,K,FO=s.j['thigh'+side],s.j['shin'+side],s.j['foot'+side]; out['shin'+side]=T+rotation(FO-T,np.array([sg*.012,FO[1]-T[1],FO[2]-T[2]]))@(K-T)
        return out
    def along(s,p,side):  # how far down the arm: 0 shoulder, 1 elbow, 2 wrist
        S,E,HA=(s.j[k+side] for k in('arm','fore','hand')); a=(p-S)@(E-S)/((E-S)@(E-S)); b=(p-E)@(HA-E)/((HA-E)@(HA-E)); return np.where(a<1,a,1+np.maximum(b,0))
def drape(f,k,top,bottom=0):  # cloth hangs from the widest place above
    f=f.copy(); kk=k if callable(k) else (lambda z:k)
    for z in range(int((top-LO[2])/h),max(int((bottom-LO[2])/h),0),-1): f[:,:,z-1]=np.maximum(f[:,:,z-1],f[:,:,z]-kk(LO[2]+z*h)*h)
    return f
def rim(pc,depth=.008):  # folds every open edge inwards, so cloth has a thickness
    e=np.concatenate([pc.f[:,[0,1]],pc.f[:,[1,2]],pc.f[:,[2,0]]]); key=np.sort(e,1); u,i,c=np.unique(key,axis=0,return_index=True,return_counts=True); e=e[i[c==1]]
    if len(e)==0: return pc
    b=np.unique(e); new={o:len(pc.v)+k for k,o in enumerate(b)}; pc.f=np.concatenate([pc.f]+[np.array([[y,x,new[x]],[y,new[x],new[y]]]) for x,y in e])
    pc.v=np.concatenate([pc.v,pc.v[b]-pc.n[b]*depth]); pc.n=np.concatenate([pc.n,-pc.n[b]]); pc.w=np.concatenate([pc.w,pc.w[b]]); pc.part=np.concatenate([pc.part,pc.part[b]]); pc.shade=np.concatenate([pc.shade,pc.shade[b]*.6]); return pc
def skirt_weights(H,p,w,hem):
    zt=H.j['thighLeft'][2]; z=p[:,2]; k=smooth(zt+.05,max(hem,.55)+.05,z)*.93 if hem<zt+.04 else 0*z; r=.5+.5*np.sign(p[:,0])*smooth(0,.11,np.abs(p[:,0])); sh=.8*smooth(.56,.30,z) if hem<.4 else 0*z
    o=np.zeros_like(w); o[:,B['hips']]=1-k; o[:,B['thighLeft']]=k*(1-r)*(1-sh);o[:,B['thighRight']]=k*r*(1-sh);o[:,B['shinLeft']]=k*(1-r)*sh;o[:,B['shinRight']]=k*r*sh
    t=smooth(zt+.10,zt-.0,z)[:,None]; w=w.copy(); legs=[B[b] for b in('thighLeft','thighRight','shinLeft','shinRight')]; w[:,B['hips']]+=w[:,legs].sum(1); w[:,legs]=0
    return w*(1-t)+o*t
OUT={'shirt':dict(woman=0,hem=.77,sleeve=.80,ease=.017,arm=.017,k=.055,kleg=.13,leg=.012,neck=.0),
     'kurta':dict(woman=0,hem=.55,sleeve=1.93,ease=.019,arm=.016,k=.04,kleg=.11,leg=.014,neck=.0),
     'salwar':dict(woman=1,hem=.50,sleeve=1.42,ease=.010,arm=.011,k=.20,kleg=.09,leg=.017,neck=.035),
     'saree':dict(woman=1,hem=.035,sleeve=.62,ease=.004,arm=.006,k=.10,kleg=.3,leg=.01,neck=.045)}
def ribbon(path,width,bvh,part,H,off=.006,side=None,cols=3,shade=None,wfun=None,look=None,**kw):
    path=np.array(path,float); n=len(path); rows=[]
    for i in range(n):
        t=norm(path[min(i+1,n-1)]-path[max(i-1,0)]); s_=norm(np.array(side[i] if side is not None else [1,0,0],float)); w_=width[i] if hasattr(width,'__len__') else width
        for c in range(cols):
            p=path[i]+s_*w_*(c/(cols-1)-.5)
            if bvh is not None:
                q,nn,_,d=bvh.find_nearest(Vector(p)); 
                if look is not None:
                    hit=bvh.ray_cast(Vector(p+np.array(look)*.4),Vector(-np.array(look)))
                    if hit[0]: q,nn=hit[0],hit[1]
                p=np.array(q)+np.array(nn)*off
            rows.append(p)
    v=np.array(rows); f=[]
    for i in range(n-1):
        for c in range(cols-1): a=i*cols+c; f+=[(a,a+1,a+cols+1),(a,a+cols+1,a+cols)]
    f=np.array(f); nrm=normals(v,f)
    if bvh is not None:
        ref=np.array([bvh.find_nearest(Vector(p))[1] for p in v]); 
        if (nrm*ref).sum()<0: f=f[:,::-1]; nrm=-nrm
    sh=np.ones(len(v)) if shade is None else np.tile(shade,n)
    q_=Piece(v,f,part,w=wfun(v),shade=sh,n=nrm,**kw); q_.thin=True; q_.noao=True; return q_
def collar(H,cloth,ny,zc,NR,folded):
    """A standing neckband that follows the neck and rests on the shirt; on a shirt it folds over into two points."""
    neck=BVHTree.FromPolygons(H.v.tolist(),TRI.tolist()); k=44; gap=.10 if folded else .05; A=np.linspace(gap,2*np.pi-gap,k); rows=[]; C=np.array([0,ny,0])
    d=np.stack([np.sin(A),np.cos(A),0*A],1); turn=np.minimum(A,2*np.pi-A)  # 0 in front, pi behind
    def skin(z): # the neck's own width at a height, seen from outside
        r=[]
        for q,zz in zip(d,z):
            hit=neck.ray_cast(Vector((C+q*.10)+[0,0,zz]),Vector(-q)); r.append(.10-hit[3] if hit[0] else .055)
        return nd.gaussian_filter1d(np.array(r),1.5,mode='nearest')
    R0=NR+.007; base=[]
    for q in d:
        edge=zc-.55*(ny+q[1]*R0-H.j['head'][1])+.004; hit=cloth.ray_cast(Vector(C+q*R0+[0,0,H.j['head'][2]+.0]),Vector((0,0,-1))); base.append(min(hit[0][2],edge) if hit[0] else edge)
    base=nd.gaussian_filter1d(np.array(base),2,mode='nearest'); tall=(.027 if folded else .022)+.008*smooth(1.2,3.0,turn); top=base+tall; rt=np.minimum(np.maximum(skin(top)+.007,.050),R0+.004)
    put=lambda r,z: C+d*np.reshape(r,(-1,1))+np.stack([0*z,0*z,z],1)
    rows=[put(R0+0*A,base-.010),put(R0*.6+rt*.4,base+tall*.45),put(rt,top)]; sh=[.80,.92,1.]
    if folded:
        lay=[]; out=R0+.018+.016*smooth(.9,.15,turn)
        for q,o in zip(d,out): hit=cloth.ray_cast(Vector(C+q*o+[0,0,H.j['head'][2]]),Vector((0,0,-1))); edge=zc-.55*(ny+q[1]*o-H.j['head'][1])+.010; lay.append(min(hit[0][2],edge) if hit[0] else edge)
        lay=nd.gaussian_filter1d(np.array(lay),1.5,mode='nearest'); rows+=[put(rt+.006,top+.001),put(rt*.45+out*.55+.004,top*.45+(lay+.006)*.55+.006),put(out,lay+.0065)]; sh+=[1.,1.,.97]
    v=np.concatenate(rows); f=[]
    for i in range(len(rows)-1):
        for j in range(k-1): a=i*k+j; f+=[(a,a+k,a+k+1),(a,a+k+1,a+1)]
    f=np.array(f); n=normals(v,f); 
    if not folded and (n*np.tile(d,(len(rows),1))).sum()<0: f=f[:,::-1]; n=-n
    if folded and (n[-k:]*np.array([0,0,1])).sum()<0: f=f[:,::-1]; n=-n
    c=Piece(v,f,'top',w=H.weights(v),shade=np.repeat(sh,k),n=n,share=(1,.4,.2,0),smallest='far'); c.count=400; c.noao=True; return c
def tree_of(*pieces):
    v=np.concatenate([p.v for p in pieces]); f=[];o=0
    for p in pieces: f.append(p.f+o);o+=len(p.v)
    return BVHTree.FromPolygons(v.tolist(),np.concatenate(f).tolist())
def dress(name):
    O=OUT[name]; H=Human(O['woman']); w_=O['woman']; ps=[]; X,Y,Z=GRID[...,0],GRID[...,1],GRID[...,2]; J=H.j
    trunk=field(nd.binary_opening(H.of('hips','spine','thighLeft','thighRight')&(Z<J['head'][2]+.05),iterations=1)); hipz=J['thighLeft'][2]
    # below the hips cloth spans from leg to leg: fill each slice to its outline
    legs=H.of('hips','thighLeft','thighRight','shinLeft','shinRight'); solid=H.of('hips','spine')&(Z<J['head'][2]+.02); full=solid.copy()
    for z in range(N[2]):
        zz=LO[2]+z*h
        if zz>hipz+.02 or zz<hem_low(O): continue
        c=np.argwhere(legs[:,:,z]&(np.abs(X[:,:,z])<.26))
        if len(c)<8: continue
        hu=ConvexHull(c).equations; ii,jj=np.meshgrid(np.arange(N[0]),np.arange(N[1]),indexing='ij'); full[:,:,z]|=(hu[:,0,None,None]*ii+hu[:,1,None,None]*jj+hu[:,2,None,None]).max(0)<=.5
    neckfield=field(H.occ&(Z>J['armLeft'][2])&(np.abs(X)<.13))
    tf=drape(field(full),(lambda z:O['k'] if z<J['armLeft'][2]-.10 else 3.),J['armLeft'][2]) if name!='saree' else field(full)
    H.tf,H.trunk=tf,trunk; H.plait=-1 if name=='salwar' else 1
    armf=field(H.of('armLeft','armRight','foreLeft','foreRight')); armz=armf
    if name in('shirt','salwar','kurta'): armz=armf
    plane=lambda p,z0,slope=.55: (z0-slope*(p[:,1]-J['head'][1]))-p[:,2]
    ny=lerp(J['head'][1],J['armLeft'][1],.35); rad=lambda p:np.hypot(p[:,0],(p[:,1]-ny)*.92); NR={'shirt':.069,'kurta':.069,'salwar':.098,'saree':.105}[name]
    cut_neck=lambda p,z0,slope=.55: np.maximum(plane(p,z0,slope),rad(p)-NR)
    zc=J['head'][2]+(-.078 if not w_ else -.085)-O['neck']*.4
    def sleeve_g(p):
        g=np.full(len(p),1.)
        for sd,sg in(('Left',-1),('Right',1)):
            on=(p[:,0]*sg>np.abs(J['arm'+sd][0])*.96)&(p[:,2]>.8*0+J['arm'+sd][2]-.75); t=H.along(p,sd); ok=on&(np.sign(p[:,0])==sg)&(p[:,0]*sg>.0)
            # only points nearer the arm than the trunk
            d=np.linalg.norm(p-(J['arm'+sd]+np.clip(t,0,1)[:,None]*(J['fore'+sd]-J['arm'+sd])+np.clip(t-1,0,1.3)[:,None]*(J['hand'+sd]-J['fore'+sd])),axis=1); ok&=d<.12
            g=np.where(ok,np.minimum(g,O['sleeve']-t),g)
        return g
    f_top=np.maximum(tf+O['ease'],armz+O['arm']+.006*0)
    top_part='top'
    if name=='saree':
        v,f=surface(np.maximum(trunk+O['ease'],armf+O['arm']),0); under=J['armLeft'][2]-.215
        v,f=clip(v,f,np.minimum.reduce([sleeve_g(v),cut_neck(v,zc,.8),v[:,2]-under])); top_part='accent'
    else:
        v,f=surface(f_top,0); uncut=BVHTree.FromPolygons(v.tolist(),f.tolist()); v,f=clip(v,f,np.minimum.reduce([sleeve_g(v),cut_neck(v,zc,.55 if not w_ else .9),plane(v,zc+(.032 if not w_ else .10),.55),v[:,2]-O['hem']]))
    v,f=biggest(v,f); w=H.weights(v)
    if name!='saree': w=skirt_weights(H,v,w,O['hem'])
    # soft folds in loose cloth: real bumps, not painted lines
    n=normals(v,f); ang=np.arctan2(v[:,1],v[:,0]); loose=smooth(J['armLeft'][2]-.2,O['hem'],v[:,2])
    amp={'shirt':.0022,'kurta':.0055,'salwar':.005,'saree':0}[name]; wave=np.sin(ang*7+np.sin(v[:,2]*9)*1.1)+.5*np.sin(ang*13+v[:,2]*14)
    trunkish=w[:,B['armLeft']]+w[:,B['armRight']]+w[:,B['foreLeft']]+w[:,B['foreRight']]<.3
    v=v+n*(amp*loose*wave*trunkish)[:,None]
    for sd in('Left','Right'):
        t=H.along(v,sd); m=(~trunkish)&(np.sign(v[:,0])==(-1 if sd=='Left' else 1)); v=v+n*(.0016*np.sin(t*34+ang*2)*np.exp(-((t-1.0)/.28)**2)*m*(O['sleeve']>1))[:,None]
    T=Piece(v,f,top_part,w=w); T.count=1050; T.rim=True; ps.append(T)
    pre=tree_of(T)
    # collar / neckband
    if name in('shirt','kurta'):
        ps.append(collar(H,uncut,ny,zc,NR,name=='shirt'))
        end=O['hem']+.012 if name=='shirt' else 1.14
        zz=np.linspace(zc-.030,end,26 if name=='shirt' else 11); ps.append(ribbon([[0,.3,z] for z in zz],.026,pre,'top',H,off=.0045,look=[0,1,0],shade=[.80,1,.80],wfun=lambda p:near_w(T,p),share=(1,1,0,0),smallest='mid'))
        if name=='shirt': ps.append(ribbon([[-.075,.3,z] for z in(1.235,1.20,1.165,1.145)],[.072,.072,.072,.05],pre,'top',H,off=.0045,look=[0,1,0],shade=[.86,.97,.97,.86],cols=4,wfun=lambda p:near_w(T,p),share=(1,0,0,0),smallest='near'))
    if name=='salwar':
        zz=0 # a trimmed neckline in the dupatta's colour
        v,f=surface(np.maximum(tf+O['ease'],neckfield),.0025); v,f=clip(v,f,np.minimum.reduce([np.maximum(plane(v,zc,.9),rad(v)-NR+.004),-np.maximum(plane(v,zc-.013,.9),rad(v)-NR-.010),zc+.075-v[:,2]])); v,f=biggest(v,f,.3); c=Piece(v,f,'accent',w=H.weights(v)); c.count=130; ps.append(c)
    # trousers, or the saree's skirt
    if name!='saree':
        both=[]
        for sd,sg in(('Left',-1),('Right',1)):
            lf=field(H.of('thigh'+sd,'shin'+sd)&(Z>.05)); both.append(drape(lf,lambda z:O['kleg'] if z<J['shinLeft'][2]+.02 else 1.,1.0,.03))
        lf=np.maximum(np.maximum(*both),field(H.of('hips'))); v,f=surface(lf,O['leg']); hem=.052 if name!='salwar' else .062
        v,f=clip(v,f,np.minimum(v[:,2]-hem,min(O['hem']+(.075 if name=='shirt' else .03),hipz-.005)-v[:,2])); v,f=biggest(v,f); w=H.weights(v); n=normals(v,f)
        bunch=np.exp(-((v[:,2]-.10)/.05)**2)*.0035+np.exp(-((v[:,2]-J['shinLeft'][2])/.07)**2)*.0015; v=v+n*(bunch*np.sin(v[:,2]*(150 if name!='salwar' else 120)+3*np.arctan2(v[:,1],np.abs(v[:,0])-.13)))[:,None]
        v=v-n*((.010 if name=='shirt' else .013)*smooth(O['hem']-.05,O['hem']+.01,v[:,2]))[:,None]; v,f=v,f
        L=Piece(v,f,'legs',w=w); L.count=620; L.rim=True; ps.append(L)
    else:
        waist=J['spine'][2]+.075; H.sf=sf=drape(field(full),lambda z:.05 if z<.75 else .3,hipz+.05,0); v,f=surface(sf,.010); v,f=clip(v,f,np.minimum(v[:,2]-O['hem'],waist-v[:,2])); v,f=biggest(v,f); n=normals(v,f); a=np.arctan2(v[:,1],v[:,0]); front=np.exp(-(v[:,0]/.07)**2)*(v[:,1]>0)
        v=v+n*((.004*np.sin(a*11+np.sin(v[:,2]*6))*smooth(waist,.3,v[:,2]))+front*(.010+.007*np.sin(v[:,0]*190))*smooth(waist+.02,waist-.08,v[:,2]))[:,None]
        S=Piece(v,f,'top',w=skirt_weights(H,v,H.weights(v),O['hem'])); S.count=1150; S.rim=True; ps.append(S)
    # skin: only what shows
    sv=H.v; g=np.maximum.reduce([np.where((np.abs(sv[:,0])<.17)&(sv[:,2]>1.1),np.minimum(-plane(sv,zc-.050-(.05 if w_ else 0),.55 if not w_ else .9),np.where(sv[:,2]>zc+.05,1.,NR+.045-rad(sv))),-1)]+[np.where(np.sign(sv[:,0])==sg,np.where(ARMW[:len(sv)]>.5,H.along(sv,sd)-(O['sleeve']-.16),-1),-1) for sd,sg in(('Left',-1),('Right',1))]+([np.minimum(sv[:,2]-(J['spine'][2]+.05),J['armLeft'][2]-.195-sv[:,2])] if name=='saree' else []))
    lips=LIPS[:len(sv)]
    sk=TRI[(g[TRI]>0).any(1)]; bvh=BVHTree.FromPolygons(sv.tolist(),TRI.tolist()); dirs=norm(np.random.default_rng(1).normal(size=(70,3))); nb=normals(sv,TRI)
    seen=np.zeros(len(sv),bool)
    for i in np.unique(sk):
        o=Vector(sv[i]+nb[i]*.0008); seen[i]=any(bvh.ray_cast(o,Vector(d),.5)[0] is None for d in dirs if d@nb[i]>.1)
    sk=sk[seen[sk].any(1)]
    headmask=(np.abs(sv[sk].mean(1)[:,0])<.17)&(sv[sk].mean(1)[:,2]>1.15)
    for m,count in((headmask,1750),(~headmask,820)):
        if not m.any(): continue
        v,f=compact(sv,sk[m]); pc=Piece(v,f,'skin',w=H.weights(v,2),n=None); 
        full_n=nb[np.unique(sk[m])]; pc.n=full_n; pc.count=count; pc.share=(1,.29,.105,.036); ps.append(pc)
    face=bvh; Head=J['head']; HV=sv
    # eyes
    for sd in('l','r'):
        e=ids(f'helper-{sd}-eye'); sset=set(e); q=[x for x in F if all(i in sset for i in x)]; t=np.array([a for x in q for a in([x[:3],[x[0],x[2],x[3]]] if len(x)==4 else [x])]); v,f=compact(sv,t); c=v.mean(0); r=np.linalg.norm(v-c,axis=1).max(); d=norm(v-c); front=np.array([-.03 if c[0]>0 else .03,1,-.02]); front/=np.linalg.norm(front)
        # finer ball so the iris is round
        for _ in range(1):
            tv=v[f].reshape(-1,3); 
        th=np.linspace(0,1.45,8); ph=np.linspace(0,2*np.pi,17)[:-1]; ax=norm(np.cross(front,[0,0,1])); up=np.cross(ax,front); vv=[];ff=[];pp=[];ss=[]
        rings=[0,.20,.201,.40,.401,.8,1.2]; kinds=['eyes','eyes','eyes','eyes','eyeWhites','eyeWhites','eyeWhites']; sh=[.25,.25,1.9,1.25,.86,.90,.6]
        for a,kd,sa in zip(rings,kinds,sh):
            for b_ in ph: vv.append(c+r*(np.cos(a)*front+np.sin(a)*(np.cos(b_)*ax+np.sin(b_)*up))); pp.append(P[kd]); ss.append(min(sa,1))
        k=len(ph)
        for a in range(len(rings)-1):
            for b_ in range(k): i0=a*k+b_;i1=a*k+(b_+1)%k; ff+=[(i0,i1,i1+k),(i0,i1+k,i0+k)]
        vv=np.array(vv);ff=np.array(ff);nn=norm(vv-c)
        if (np.cross(vv[ff[:,1]]-vv[ff[:,0]],vv[ff[:,2]]-vv[ff[:,0]])*nn[ff[:,0]]).sum()<0: ff=ff[:,::-1]
        w=np.zeros((len(vv),11));w[:,B['head']]=1; ps.append(Piece(vv,ff,pp,w=w,shade=ss,n=nn,share=(1,.35,0,0),smallest='mid')); ps[-1].noao=True
        sg=1 if c[0]>0 else -1
        hw=lambda p:np.tile(np.eye(11)[B['head']],(len(p),1))
        # upper lid line and brow, laid on the face
        lid=ids(f'helper-{sd}-eyelashes-2'); lv=sv[lid]; 
        xs=np.linspace(c[0]-sg*.013,c[0]+sg*.0165,7); lz=[]
        for x in xs:
            m=np.abs(lv[:,0]-x)<.004; lz.append(lv[m][:,2].min() if m.any() else np.nan)
        lz=np.array(lz); ok=~np.isnan(lz); lz=np.interp(np.arange(7),np.arange(7)[ok],lz[ok])
        ps.append(ribbon([[x,.4,z+.0012] for x,z in zip(xs,lz)],[.0012,.0022,.0028,.003,.003,.0026,.0014] if not w_ else [.0018,.003,.0038,.0042,.0042,.0040,.003],face,'eyes',H,off=.0014,side=[[0,0,1]]*7,look=[0,1,0],wfun=hw,share=(1,1,0,0),smallest='mid')); ps[-1].noao=True
        bz=c[2]+(.0215 if not w_ else .0235); bx=np.linspace(c[0]-sg*.017,c[0]+sg*.024,8); arch=np.array([.0010,.0018,.0026,.0034,.0038,.0032,.0010,-.0026])*(1 if not w_ else 1.15)
        ps.append(ribbon([[x,.4,bz+a] for x,a in zip(bx,arch)],np.array([.0040,.0058,.0062,.0060,.0054,.0044,.0030,.0012])*(1 if not w_ else .62),face,'eyes',H,off=.0013,side=[[0,0,1]]*8,look=[0,1,0],shade=[1,1,1],wfun=hw,share=(1,1,1,0),smallest='far')); ps[-1].noao=True
    # lips: the body's own lips, painted
    li=TRI[(lips[TRI]>.5).all(1)&(sv[TRI].mean(1)[:,1]>Head[1]+.05)&seen[TRI].any(1)]
    if len(li): v,f=compact(sv,li); n=nb[np.unique(li)]; ps.append(Piece(v+n*.0007,f,'lips' if w_ else 'skin',w=hw(v),shade=np.full(len(v),1. if w_ else .74),n=n,share=(1,.5,0,0),smallest='mid')); ps[-1].count=260; mouth=v
    if not w_:
        mz=mouth[:,2].max(); mx=np.abs(mouth[:,0]).max(); xs=np.linspace(-mx*1.08,mx*1.08,11); u=np.abs(xs)/mx
        ps.append(ribbon([[x,.4,mz+.0062-.0062*a**1.6] for x,a in zip(xs,u)],[.0035+.0075*(1-a/1.08)**.6 for a in u],face,'moustache',H,off=.0026,side=[[0,0,1]]*11,look=[0,1,0],cols=4,wfun=hw,share=(1,1,1,0),smallest='far')); ps[-1].noao=True
    hair(H,ps,hw,sv,nb,w_)
    # shoes
    for sd,sg in(('Left',-1),('Right',1)):
        fo=H.of('shin'+sd)&(Z<.115); foot=field(fo); sole=nd.binary_dilation(fo&(Z<.06),iterations=1).any(2); sl=np.zeros(N,bool); 
        for z in range(N[2]):
            zz=LO[2]+z*h
            if 0.0<=zz<=.022: sl[:,:,z]=nd.binary_closing(sole,iterations=3)
        ff=np.maximum(nd.gaussian_filter(foot,1.5)+.006,field(sl)); v,f=surface(ff,0); v,f=clip(v,f,np.minimum(.088-v[:,2]-.12*(v[:,1]-J['foot'+sd][1])*0,v[:,2]-.002)); v,f=biggest(v,f); w=H.weights(v); w[:]=0; w[:,B['shin'+sd]]=1
        s_=Piece(v,f,'shoes',w=w,shade=np.where(v[:,2]<.020,.45,1)); s_.count=240; ps.append(s_)
    extras(name,H,ps,O,T,zc)
    return H,ps
def hem_low(O): return max(O['hem']-.05,0)
def near_w(T,p): return T.w[cKDTree(T.v).query(p)[1]]
def hair(H,ps,hw,sv,nb,w_):
    c=np.array([0,0,0.]); hd=np.unique(TRI[sv[TRI].mean(1)[:,2]>H.j['head'][2]+.02]); top=sv[hd][:,2].max(); m=sv[hd]; m=m[m[:,2]>top-.12]; c=np.array([0,(m[:,1].max()+m[:,1].min())/2,top-.10]); half=(m[:,1].max()-m[:,1].min())/2
    ear=(top-.135)
    def region(p,line):  # >0 where hair grows; line(front) gives the lower edge as a depth below the crown
        d=p-c; front=d[:,1]/half; return p[:,2]-(top-line(front,p))
    def cut(line,thick,part,count,grow=.030):
        g=region(sv,line); t=TRI[(sv[TRI].mean(1)[:,2]>H.j['head'][2]-.02)&(nb[TRI].mean(1)@np.array([0,0,1])>-.75)]; 
        ears=(EARS[:len(sv)]>.5)&(np.abs(sv[:,0])>.05)
        v,f=clip(sv,t,g); k=cKDTree(sv).query(v)[1]; f=f[~ears[k][f].any(1)]; v,f,k=compact(v,f,k); v,f2=v,f; keep=biggest(v,f,.3); v,f=keep; k=cKDTree(sv).query(v)[1]; n=nb[k]; gg=region(v,line); 
        up=smooth(-.2,.9,n[:,2]); a=np.arctan2(v[:,0],v[:,1]-c[1]+.03); strands=(.0026 if part=='hairShort' else .0014)*np.sin(a*19+v[:,2]*70+np.sin(a*5)*2)+.0014*np.sin(a*41-v[:,2]*35)
        t_=thick*smooth(-.004,grow,gg)*(.40+.60*up)*(1+(.22*smooth(-.04,.05,v[:,0])*smooth(.0,.09,v[:,1]-c[1]) if part=='hairShort' else 0))+.0012; v=v+n*(t_+strands*smooth(0,.03,gg))[:,None]; 
        part_=np.exp(-(v[:,0]/.0035)**2)*(v[:,1]>c[1]-.04)*(part=='hairLong'); v=v-n*(.004*part_)[:,None]; pc=Piece(v,f,part,w=hw(v),shade=np.clip(.90+strands*60,0,1)*(1-.45*part_)); pc.count=count; pc.share=(1,.5,.2,.08); ps.append(pc); pc.noao=True; return pc
    def men(fr,p): return .010*np.exp(-((np.abs(p[:,0])-.0)/.022)**2)*(fr>.6)-.006*np.exp(-((np.abs(p[:,0])-.047)/.014)**2)*(fr>.5)+np.interp(fr,[-1.2,-.75,-.35,-.12,.10,.34,.52,.72,.86,1.1],[.200,.192,.165,.120,.112,.108,.082,.058,.052,.050])
    def women(fr,p): return np.interp(fr,[-1.2,-.7,-.3,0,.25,.5,.72,.9,1.1],[.215,.212,.195,.160,.126,.094,.064,.050,.046])-.008*np.exp(-(p[:,0]/.014)**2)*(fr>.4)
    cut(men,.0195,'hairShort',520); L=cut(women,.0165,'hairLong',620,.040)
    # a plait down the back, following the neck and the spine
    bv=tree_of(ps[0]); sd=H.plait; back=m[:,1].min(); aS=H.j['armLeft'][2]
    body=BVHTree.FromPolygons(sv.tolist(),TRI.tolist()); way=[[0,back+.012,top-.150],[sd*.022,back+.012,top-.180],[sd*.050,back+.030,top-.212],[sd*.070,back+.065,aS+.095]]
    for z,x in zip(np.linspace(aS+.055,1.06,9),np.linspace(.080,.088,9)):
        q=[b.ray_cast(Vector((sd*x,.6,z)),Vector((0,-1,0)))[0] for b in(bv,body)]; way.append([sd*x,max(a[1] for a in q if a is not None)+.017,z])
    way=np.array(way); pts=np.stack([np.interp(np.linspace(0,len(way)-1,15),range(len(way)),way[:,a]) for a in range(3)],1); pts=nd.gaussian_filter1d(pts,.7,axis=0,mode='nearest')
    v=[];f=[];k=8; fine=np.linspace(0,14,43)
    for i,u in enumerate(fine):
        p=np.array([np.interp(u,range(15),pts[:,a]) for a in range(3)]); go=norm(np.array([np.interp(min(u+.5,14),range(15),pts[:,a])-np.interp(max(u-.5,0),range(15),pts[:,a]) for a in range(3)])); e1=norm(np.cross(go,[0,1.,.01])); e2=np.cross(e1,go); r=(.017-.006*u/14)*(1+.22*abs(np.sin(u*1.9)))*(1 if u<13.4 else .45)
        for b_ in range(k): a=2*np.pi*b_/k; v.append(p+r*1.12*np.cos(a)*e1+r*.85*np.sin(a)*e2)
        if i: 
            for b_ in range(k): q0=(i-1)*k+b_;q1=(i-1)*k+(b_+1)%k; f+=[(q0,q0+k,q1+k),(q0,q1+k,q1)]
    v=np.array(v);f=np.array(f); n=normals(v,f)
    if (n*(v-np.repeat(v.reshape(-1,k,3).mean(1),k,0))).sum()<0: f=f[:,::-1]
    z=v[:,2]; t=smooth(H.j['head'][2]-.10,H.j['head'][2]+.06,z); w=np.zeros((len(v),11)); w[:,B['head']]=t; w[:,B['spine']]=1-t; pc=Piece(v,f,'hairLong',w=w,shade=.8+.2*np.abs(np.sin(np.repeat(fine,k)*1.9+np.tile([0,1.57]*4,43)))); pc.count=300; ps.append(pc); pc.noao=True
    # a cap
    occ=H.occ&(GRID[...,2]>top-.17); v,f=surface(nd.gaussian_filter(field(occ),2.0),.0315); edge=lambda p: p[:,2]-(top-.083+.030*np.clip((p[:,1]-c[1])/half,-1,1)*1); v,f=clip(v,f,edge(v)); v,f=biggest(v,f,.4); pc=Piece(v,f,'cap',w=hw(v)); pc.count=230; pc.rim=True; ps.append(pc); pc.noao=True
    fy=v[:,1].max(); a=np.linspace(-1.05,1.05,11); vv=[]; ec=c[1]; hx=np.abs(v[:,0]).max()
    for r_,dz in((.97,0),(1.32,-.006),(1.62,-.018)):
        for t in a: y=np.cos(t)*(fy-ec); x=np.sin(t)*hx; k_=1+(r_-1)*np.cos(t*1.45)**.8 if np.cos(t*1.45)>0 else 1.; vv.append([x*(1+(k_-1)*.25),ec+y*k_,top-.083+.030*np.cos(t)+dz*np.cos(t)])
    vv=np.array(vv);f=[]
    for i in range(2):
        for j_ in range(10): q=i*11+j_; f+=[(q,q+11,q+12),(q,q+12,q+1)]
    f=np.array(f); n=normals(vv,f); 
    if n[:,2].mean()<0: f=f[:,::-1];n=-n
    ps.append(Piece(vv,f,'cap',w=hw(vv),shade=np.full(33,.85),n=n,share=(1,1,1,0),smallest='far')); ps[-1].noao=True
def smooth_edges(v,f,times=14):
    """Evens out a cut edge without folding the cloth behind it: edge points follow the edge, the others follow their neighbours."""
    e=np.concatenate([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]); u,c=np.unique(np.sort(e,1),axis=0,return_counts=True); rim_=u[c==1]; edge=np.zeros(len(v),bool); edge[rim_]=True; v=v.copy()
    def mean(pairs):
        s=np.zeros_like(v); k=np.zeros(len(v))
        for a,b in((0,1),(1,0)): np.add.at(s,pairs[:,a],v[pairs[:,b]]); np.add.at(k,pairs[:,a],1)
        return s/np.maximum(k,1)[:,None]
    for _ in range(times): a,b=mean(u),mean(rim_); v=np.where(edge[:,None],.5*v+.5*b,.5*v+.5*a)
    return v
def scarf(base,path,width,part,wfun,folds,count,lift):
    """A strip of cloth cut out of a loose copy of the clothes' own surface, along a path over the body: it can only lie on it."""
    v,f=base; bv=BVHTree.FromPolygons(v.tolist(),f.tolist()); path=np.array(path,float); u=np.linspace(0,len(path)-1,90); P0=np.stack([np.interp(u,range(len(path)),path[:,k]) for k in range(3)],1); P0=nd.gaussian_filter1d(P0,3,axis=0,mode='nearest')
    on=np.array([bv.find_nearest(Vector(q))[0][:] for q in P0]); on=nd.gaussian_filter1d(on,2.5,axis=0,mode='nearest'); W=np.interp(u,range(len(path)),width)
    d,i=cKDTree(on).query(v); T_=norm(np.gradient(on,axis=0)); g=W[i]/2-d; e0=((v-on[0])*T_[0]).sum(1); e1=((on[-1]-v)*T_[-1]).sum(1); g=np.where(i<4,np.minimum(g,e0+.004),g); g=np.where(i>85,np.minimum(g,e1+.004),g)
    v2,f2=clip(v,f,g); v2,f2=biggest(v2,f2,.2); v2=smooth_edges(v2,f2); d,i=cKDTree(on).query(v2); n=normals(v2,f2); side=np.cross(T_[i],n); c=((v2-on[i])*side).sum(1)/W[i]
    wave=np.sin(c*2*np.pi*folds+np.sin(u[i]*2)); v2=v2+n*(lift+.0035*wave)[:,None]
    pc=Piece(v2,f2,part,w=wfun(v2),shade=.90+.10*wave); pc.count=count; pc.share=(1,.5,.24,0); pc.smallest='far'; pc.thin=True; pc.noao=True; pc.rim=True; return pc
def extras(name,H,ps,O,T,zc):
    bv=tree_of(*[p for p in ps if p.part[0] in(P['top'],P['accent'],P['legs'])]); sh=H.j['armLeft'][2]; Z=GRID[...,2]; J=H.j
    if name=='shirt' or name=='kurta' or name=='salwar': base=surface(H.tf+O['ease'],0)
    else: base=surface(np.maximum(np.where(Z<J['spine'][2]+.075,H.sf+.021,-1),H.trunk+.008),0)
    if name=='salwar':
        path=[[.098,-.2,.72],[.100,-.2,.95],[.100,-.2,1.15],[.098,-.12,sh+.0],[.096,-.02,sh+.09],[.090,.10,sh+.02],[.070,.2,1.22],[.02,.2,1.10],[-.05,.2,.98],[-.10,.2,.85],[-.115,.2,.70]]
        ps.append(scarf(base,path,[.14,.14,.13,.11,.10,.10,.115,.13,.14,.145,.145],'accent',lambda p:trunk_w(H,p),2.5,320,.012))
    if name=='saree':
        wa=J['spine'][2]+.05
        path=[[.15,-.02,wa-.05],[.13,.2,wa+.0],[.06,.2,1.08],[-.02,.2,1.17],[-.075,.2,sh-.06],[-.098,.10,sh+.02],[-.102,-.0,sh+.09],[-.102,-.12,sh+.0],[-.100,-.2,1.12],[-.096,-.2,.92],[-.092,-.2,.72],[-.09,-.2,.58]]
        ps.append(scarf(base,path,[.12,.16,.19,.20,.17,.13,.115,.13,.16,.18,.19,.19],'top',lambda p:trunk_w(H,p),3.5,470,.012))
    if not H.woman:
        path=[[-.085,.2,.98],[-.085,.2,1.10],[-.085,.2,sh-.08],[-.082,.10,sh+.02],[-.075,-.01,sh+.095],[-.04,-.10,sh+.105],[.04,-.10,sh+.105],[.075,-.01,sh+.095],[.082,.10,sh+.02],[.085,.2,sh-.08],[.085,.2,1.06],[.085,.2,.90]]
        ps.append(scarf(base,path,[.075]*12,'gamchha',lambda p:trunk_w(H,p),1.5,200,.012))
    if name=='shirt':
        q=np.array(bv.ray_cast(Vector((0,-.6,1.18)),Vector((0,1,0)))[0]); v=[];f=[];k=20
        for i,(z,rx,ry,dy) in enumerate([(.93,.03,.02,0),(.93,.125,.055,0),(.97,.142,.066,0),(1.10,.146,.070,0),(1.24,.140,.064,0),(1.33,.110,.046,.01),(1.35,.03,.015,.015)]):
            for b_ in range(k): a=2*np.pi*b_/k; e=.45; v.append([rx*np.sign(np.cos(a))*abs(np.cos(a))**e,q[1]-.058+dy+ry*np.sign(np.sin(a))*abs(np.sin(a))**e,z])
            if i:
                for b_ in range(k): q0=(i-1)*k+b_;q1=(i-1)*k+(b_+1)%k; f+=[(q0,q1,q1+k),(q0,q1+k,q0+k)]
        v=np.array(v);f=np.array(f);n=normals(v,f); w=np.zeros((len(v),11));w[:,B['spine']]=1; ps.append(Piece(v,f,'bag',w=w,shade=np.where((v[:,2]>1.15)&(v[:,2]<1.3),.85,1),n=n,share=(1,.6,.4,0),smallest='far')); ps[-1].noao=True
        for sg in(-1,1): ps.append(ribbon([[sg*.085,-.12,sh+.0],[sg*.094,.0,sh+.06],[sg*.10,.12,sh+.02],[sg*.108,.3,1.22],[sg*.135,.2,1.08],[sg*.15,.0,1.02]],.030,bv,'bag',H,off=.006,cols=2,wfun=lambda p:np.tile(np.eye(11)[B['spine']],(len(p),1)),share=(1,1,0,0),smallest='mid')); ps[-1].noao=True
def trunk_w(H,p):
    z=p[:,2]; t=smooth(H.j['hips'][2]+.02,H.j['spine'][2]+.14,z); w=np.zeros((len(p),11)); w[:,B['spine']]=t; w[:,B['hips']]=1-t; return skirt_weights(H,p,w,z.min())
LEVELS=['near','mid','far','tiny']
def assemble(H,ps,level):
    li=LEVELS.index(level); out=[]
    for p in ps:
        if LEVELS.index(p.smallest)<li or p.share[li]==0: continue
        base=min(getattr(p,'count',len(p.f)),len(p.f)); c=max(int(base*p.share[li]),8)
        v,f=decimate(p.v,p.f,c); k=cKDTree(p.v).query(v)[1]; k3=cKDTree(p.v).query(v,k=min(4,len(p.v)))[1]
        q=Piece(v,f,p.part[k],w=p.w[k3].mean(1),shade=p.shade[k],n=norm(p.n[k3].sum(1)))
        # decimation may flip nothing, but check against the smooth surface
        fn=np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]]); 
        if (fn*q.n[f[:,0]]).sum()<0: q.f=q.f[:,::-1]
        if getattr(p,'rim',False) and li<1: q=rim(q)
        q.noao=getattr(p,'noao',False); q.thin=getattr(p,'thin',False); out.append(q)
    for q in out: q.w=q.w/q.w.sum(1,keepdims=True); v0=q.v; q.v=H.pose(v0,q.w); q.n=norm(H.pose(v0+q.n*.002,q.w)-q.v)
    return out
def occlusion(ps):
    core=[q for q in ps if q.part[0] not in OPTIONAL and not q.thin]; bv=tree_of(*core); d=norm(np.random.default_rng(3).normal(size=(56,3)))
    for q in ps:
        if q.noao: q.ao=np.ones(len(q.v)); continue
        a=np.empty(len(q.v))
        for i in range(len(q.v)):
            up=d[d@q.n[i]>.08]; o=Vector(q.v[i]+q.n[i]*.004); c=up@q.n[i]; hit=np.array([bv.ray_cast(o,Vector(x),.28)[0] is not None for x in up]); a[i]=1-(c*hit).sum()/c.sum()
        q.ao=.58+.42*np.clip(a*1.08,0,1)
def write(path,models,joints):
    chunks=[];views=[];acc=[];size=0
    def add(arr,ct,ty,tgt,count,**k):
        nonlocal size
        b=arr.tobytes(); b+=b'\0'*(-len(b)%4); views.append({'buffer':0,'byteOffset':size,'byteLength':len(b),**({'target':tgt} if tgt else {}),**({'byteStride':4} if ct!=5126 and tgt==34962 else {})}); chunks.append(b); size+=len(b); acc.append({'bufferView':len(views)-1,'componentType':ct,'count':count,'type':ty,**k}); return len(acc)-1
    G=lambda v:np.stack([v[...,0],v[...,2],-v[...,1]],-1); meshes=[];nodes=[]
    for name,ps in models:
        v=np.concatenate([p.v for p in ps]);n=np.concatenate([p.n for p in ps]);w=np.concatenate([p.w for p in ps]);part=np.concatenate([p.part for p in ps]);sh=np.concatenate([p.shade*p.ao for p in ps]); f=[];o=0
        for p in ps: f.append(p.f+o);o+=len(p.v)
        f=np.concatenate(f); assert len(v)<65536
        top=np.argsort(-w,1)[:,:4]; tw=np.take_along_axis(w,top,1); tw[tw<.01]=0; tw/=tw.sum(1,keepdims=True); by=np.round(tw*255).astype(int); by[:,0]+=255-by.sum(1); top[by==0]=0
        g=G(v).astype('<f4'); nn=np.zeros((len(v),4),np.int8); nn[:,:3]=np.round(G(n)*127); pa=np.zeros((len(v),4),np.uint8); pa[:,0]=part; pa[:,1]=np.clip(np.round(sh*255),0,255)
        k=len(v); meshes.append({'name':name,'primitives':[{'attributes':{'POSITION':add(g,5126,'VEC3',34962,k,min=g.min(0).tolist(),max=g.max(0).tolist()),'NORMAL':add(nn,5120,'VEC3',34962,k,normalized=True),'JOINTS_0':add(top.astype(np.uint8),5121,'VEC4',34962,k),'WEIGHTS_0':add(by.astype(np.uint8),5121,'VEC4',34962,k,normalized=True),'_PARTANDSHADE':add(pa,5121,'VEC2',34962,k)},'indices':add(f.astype('<u2').ravel(),5123,'SCALAR',34963,f.size)}]}); nodes.append({'name':name,'mesh':len(meshes)-1,'skin':0})
    par={'spine':'hips','head':'spine','armLeft':'spine','armRight':'spine','foreLeft':'armLeft','foreRight':'armRight','thighLeft':'hips','thighRight':'hips','shinLeft':'thighLeft','shinRight':'thighRight'}
    bn=[]
    for b in BONES:
        t=G(joints[b])-(G(joints[par[b]]) if b in par else 0); c=[B[x] for x in BONES if par.get(x)==b]; bn.append({'name':b,'translation':[float(x) for x in t],**({'children':c} if c else {})})
    ib=np.zeros((11,16),'<f4'); 
    for i,b in enumerate(BONES): ib[i,[0,5,10,15]]=1; ib[i,12:15]=-G(joints[b])
    doc={'asset':{'version':'2.0','generator':'Darkverse build-people.py (bodies: MakeHuman base mesh, CC0)','extras':{'bodyParts':PARTS}},'extensionsUsed':['KHR_mesh_quantization'],'extensionsRequired':['KHR_mesh_quantization'],'scene':0,'scenes':[{'nodes':[0]+[11+i for i in range(len(nodes))]}],'nodes':bn+nodes,'meshes':meshes,'skins':[{'joints':list(range(11)),'inverseBindMatrices':add(ib,5126,'MAT4',None,11),'skeleton':0}]}
    doc.update(buffers=[{'byteLength':size}],bufferViews=views,accessors=acc); js=json.dumps(doc,separators=(',',':')).encode(); js+=b' '*(-len(js)%4); bi=b''.join(chunks)
    open(path,'wb').write(struct.pack('<4sIIII',b'glTF',2,28+len(js)+len(bi),len(js),0x4e4f534a)+js+struct.pack('<II',len(bi),0x004e4942)+bi); print('wrote',path,round(os.path.getsize(path)/1024),'KB')
if __name__=='__main__':
    names=sys.argv[2].split(',') if len(sys.argv)>2 else list(OUT); models=[]; J=[]
    for n in names:
        H,ps=dress(n); J.append(H.joints()); c=[]
        for l in LEVELS: q=assemble(H,ps,l); occlusion(q); models.append((f'{n}-{l}',q)); c.append(sum(len(x.f) for x in q))
        print(n,'triangles',c,flush=True)
    # one skeleton for everybody: the middle of the men's and the women's
    joints={b:np.mean([j[b] for j in J],0) for b in BONES}
    for b in BONES: 
        if b in('hips','spine','head'): joints[b][0]=0
    write(sys.argv[1],models,joints)
