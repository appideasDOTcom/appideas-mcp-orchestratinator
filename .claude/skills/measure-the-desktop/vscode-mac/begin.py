# Begin a conversation as a person would, in an interactive Claude Code on a
# pty with nothing on screen: python3 begin.py <folder> <word>
# One haiku turn. The session is the newest .jsonl under ~/.claude/projects/
# for that folder. Claude Code keeps an entry for the folder in
# ~/.claude.json afterwards: use a scratch folder, and say it is left.
import os,pty,sys,time,select,re,struct,fcntl,termios,signal
folder,word=sys.argv[1:3]
env={k:v for k,v in os.environ.items() if not k.startswith(('CLAUDE','ORCH_'))}
env['TERM']='xterm-256color'
pid,fd=pty.fork()
if pid==0:
    os.chdir(folder); os.execvpe('claude',['claude','--model','haiku'],env)
fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack('HHHH',40,120,0,0))
buf=''
def rd(sec):
    global buf
    end=time.time()+sec
    while time.time()<end:
        r,_,_=select.select([fd],[],[],0.2)
        if r:
            try: buf+=os.read(fd,65536).decode('utf8','replace')
            except OSError: return
def txt(): return re.sub(r'\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07','',buf)
rd(5)
if 'trust' in txt().lower(): print('trust question answered'); os.write(fd,b'\r'); rd(4)
buf=''
os.write(fd,f'Reply with exactly: {word}'.encode()); rd(1); os.write(fd,b'\r'); rd(25)
print(txt()[-900:])
os.write(fd,b'\x03'); rd(.4); os.write(fd,b'\x03'); rd(2)
try: os.kill(pid,signal.SIGTERM)
except ProcessLookupError: pass
