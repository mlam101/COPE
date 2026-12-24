'use strict';
// A single review owns the camera until the clip ends. Superseded seeks
// and late GSI confirmations must never restart playback or move it back.
class FocusReplay {
  constructor(io) { this.io=io; this.active=null; }
  cancel() { this.active=null; }
  async run(clip, back=false) {
    const io=this.io, job={clip,phase:back?'return':'seek'};
    this.active=job;
    const valid=()=>this.active===job && io.valid();
    async function jump(tick,id) {
      if (!valid() || !await io.seek(tick) || !valid()) return false;
      if (!id) return true;
      // CS2 can ignore spec_player immediately after a seek. Keep the
      // original confirmation budget and retry only while still paused here.
      const before=io.camera().sequence;
      for (let i=0;i<=45 && valid();i++) {
        if (!io.atPause(tick)) return false;
        const camera=io.camera();
        if (camera.sequence>before && camera.player===id) return true;
        if (i===45) break;
        if (i%12===0 && !io.aim(id)) return false;
        await io.wait(60);
      }
      return false;
    }
    try {
      if (back) return await jump(clip.start,clip.player);
      if (!await jump(clip.start,clip.target) || !valid() || !io.resume()) return false;
      job.phase='play';
      let last=clip.start, stalled=0;
      while(valid()) {
        await io.wait(25);
        if (!valid()) return false;
        const pos=io.tick();
        if (pos==null || pos<last-4 || pos>last+64) return false;
        if (pos>=clip.end) {
          if (!io.pause()) return false;
          job.phase='return';
          return clip.pov ? await jump(clip.start,clip.player) : await jump(clip.end,null);
        }
        stalled=pos<=last ? stalled+1 : 0;
        if (stalled>160) return false;
        last=pos;
      }
      return false;
    } catch { return false; }
    finally { if (this.active===job) this.active=null; }
  }
}
module.exports={FocusReplay};
