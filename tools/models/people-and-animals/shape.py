# The human body: MakeHuman's CC0 base mesh, shaped into an average man or woman, in metres.
# Directions: x = their right, y = the way they face, z = up.
import json, gzip, numpy as np
from PIL import Image
import os
# Where MakeHuman's data lies (see README.md). Its assets are CC0; none of its code is used.
D=os.environ.get('MAKEHUMAN_DATA','mpfb2/src/mpfb/data').rstrip('/')+'/'
BONES=['hips','spine','head','armLeft','armRight','foreLeft','foreRight','thighLeft','thighRight','shinLeft','shinRight']
B={n:i for i,n in enumerate(BONES)}
V0=[];VT=[];F=[];FT=[]
for l in open(D+'3dobjs/base.obj'):
    if l.startswith('v '): V0.append([float(a) for a in l.split()[1:4]])
    elif l.startswith('vt '): VT.append([float(a) for a in l.split()[1:3]])
    elif l.startswith('f '):
        q=[a.split('/') for a in l.split()[1:]]; F.append([int(a[0])-1 for a in q]); FT.append([int(a[1])-1 for a in q])
V0=np.array(V0); VT=np.array(VT)
def ids(name):
    out=[]
    for a in GROUPS[name]: out+=list(range(a[0],a[1]+1)) if isinstance(a,list) else [a]
    return np.array(out)
GROUPS=json.load(open(D+'mesh_metadata/basemesh_vertex_groups.json'))
def target(path):
    d=np.zeros_like(V0)
    for l in gzip.open(D+'targets/'+path+'.target.gz','rt'):
        p=l.split()
        if len(p)==4 and p[0].isdigit(): d[int(p[0])]=[float(a) for a in p[1:]]
    return d
def collapse(n):
    s='Left' if n.endswith('_l') else 'Right' if n.endswith('_r') else ''
    b=n[:-2] if s else n
    if b in('pelvis','Root'): return [('hips',1)]
    if b=='spine_01': return [('hips',.35),('spine',.65)]
    if b in('spine_02','spine_03','clavicle'): return [('spine',1)]
    if b=='neck_01': return [('spine',.5),('head',.5)]
    if b=='head': return [('head',1)]
    if b=='upperarm': return [('arm'+s,1)]
    if b=='thigh': return [('thigh'+s,1)]
    if b in('calf','foot','ball'): return [('shin'+s,1)]
    return [('fore'+s,1)]
def body_weights():
    w=np.zeros((len(V0),11))
    for n,l in json.load(open(D+'rigs/standard/weights.game_engine.json'))['weights'].items():
        a=np.array(l,dtype=float).reshape(-1,2)
        for b,k in collapse(n): w[a[:,0].astype(int),B[b]]+=a[:,1]*k
    s=w.sum(1,keepdims=True); return np.where(s>0,w/np.maximum(s,1e-9),0)
RIG=json.load(open(D+'rigs/standard/rig.game_engine.json')); RIG=RIG.get('bones',RIG)
RAW=json.load(open(D+'rigs/standard/weights.game_engine.json'))['weights']
def turn(p,o,axis,a):
    k=axis/np.linalg.norm(axis); q=p-o; return o+q*np.cos(a)+np.cross(k,q)*np.sin(a)+k*(q@k)[:,None]*(1-np.cos(a))
def close_hands(v):  # the base body's fingers are spread wide; a relaxed hand is closed and a little curled
    v=v.copy()
    J=lambda b: v[ids(RIG[b]['head']['cube_name'])].mean(0)
    for s,flip in(('_l',1),('_r',-1)):  # first the hand in line with the forearm
        w=np.zeros(len(v))
        for b in RAW:
            if b.endswith(s) and collapse(b)[0][0].startswith('fore') and b!='lowerarm'+s: l=np.array(RAW[b],float).reshape(-1,2); w[l[:,0].astype(int)]+=l[:,1]
        e,o,k=J('lowerarm'+s),J('hand'+s),J('middle_01'+s); a,b=(o-e)/np.linalg.norm(o-e),(k-o)/np.linalg.norm(k-o); ax=np.cross(b,a); m=w>0; p=v[m]; v[m]=p+(turn(p,o,ax,.92*np.arcsin(min(np.linalg.norm(ax),1)))-p)*np.minimum(w[m],1)[:,None]
    for s,flip in(('_l',1),('_r',-1)):
        root={f:J(f+'_01'+s) for f in('index','middle','ring','pinky','thumb')}; tip={f:J(f+'_03'+s) for f in root}; mid=tip['middle']-root['middle']; mid/=np.linalg.norm(mid)
        nrm=np.cross(mid,root['pinky']-root['index'])*flip; nrm/=np.linalg.norm(nrm); across=np.cross(nrm,mid)
        for f,close,curl in(('index',.8,.14),('middle',0,.20),('ring',.8,.26),('pinky',.85,.32),('thumb',.35,.10)):
            d=tip[f]-root[f]; d/=np.linalg.norm(d); a=np.arctan2(d@across,d@mid)
            for k in(1,2,3):
                w=np.zeros(len(v))
                for q in range(k,4):
                    l=np.array(RAW[f'{f}_0{q}{s}'],float).reshape(-1,2); w[l[:,0].astype(int)]+=l[:,1]
                o=J(f'{f}_0{k}{s}'); m=w>0; p=v[m]; new=p
                if k==1: new=turn(new,o,nrm,-a*close)
                ax=across if f!='thumb' else np.cross(nrm,d); new=turn(new,o,ax,CURL*flip*curl*(1.5 if k>1 else 1)); v[m]=p+(new-p)*np.minimum(w[m],1)[:,None]
    return v
CURL=1
def human(woman):
    g='female' if woman else 'male'
    v=V0.copy(); m='macrodetails/'
    for r,k in(('caucasian',.80),('asian',.04),('african',.16)): v+=k*target(f'{m}{r}-{g}-young')
    U=lambda a,b:target(f'{m}universal-{g}-young-{a}muscle-{b}weight')
    v+=.45*U('average','average')+.40*U('min','average')+(.15*U('average','max') if woman else .15*U('min','min'))
    v+=.55*target(f'{m}proportions/{g}-young-averagemuscle-averageweight-idealproportions')
    for t,k in(([('mouth/mouth-angles-up',.55),('eyes/l-eye-scale-incr',.35),('eyes/r-eye-scale-incr',.35),('head/head-oval',.4)] if woman else [('mouth/mouth-angles-up',.45),('eyebrows/eyebrows-angle-up',.0),('chin/chin-width-incr',.25),('head/head-scale-horiz-incr',.12)])): v+=k*target(t)
    v=close_hands(v)
    v=np.stack([-v[:,0],v[:,2],v[:,1]],1)
    b=ids('body'); lo,hi=v[b,2].min(),v[b,2].max(); s=1.67/(hi-lo); v=(v-[0,0,lo])*s
    J=lambda c: v[ids(c)].mean(0)
    H=lambda bone: J(RIG[bone]['head']['cube_name'])
    j={'hips':H('pelvis'),'spine':H('spine_01'),'head':H('head')}
    for s_,k in(('Left','_l'),('Right','_r')):
        j['arm'+s_]=H('upperarm'+k); j['fore'+s_]=H('lowerarm'+k); j['thigh'+s_]=H('thigh'+k); j['shin'+s_]=H('calf'+k); j['hand'+s_]=H('hand'+k)
        j['foot'+s_]=H('foot'+k)
    y=np.mean([j['thighLeft'][1],j['spine'][1]]); v[:,1]-=y
    for q in j.values(): q[1]-=y
    return v,j
def mask(name):
    im=np.asarray(Image.open(D+'textures/'+name).convert('L')).astype(float)/255; h,w=im.shape
    uv=np.zeros((len(V0),2)); 
    for f,t in zip(F,FT): uv[f]=VT[t]
    return im[np.clip(((1-uv[:,1])*h).astype(int),0,h-1),np.clip((uv[:,0]*w).astype(int),0,w-1)]
if __name__=='__main__':
    for w in(0,1):
        v,j=human(w); print(w,v[ids('body')].min(0).round(3),v[ids('body')].max(0).round(3)); [print('  ',k,q.round(3)) for k,q in j.items()]
    wt=body_weights(); print('no weight',(wt[ids('body')].sum(1)<.5).sum())
    for n in('mpfb_lips.jpg','mpfb_face.jpg','mpfb_eyelids.jpg'): m=mask(n); print(n,m.min(),m.max(),(m>.5).sum(), human(0)[0][m>.5].min(0).round(2) if (m>.5).any() else '')
