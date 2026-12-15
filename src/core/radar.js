'use strict';
// Overview origins are the upper left in world coordinates. The reference
// frame is 1024 units even when the installed texture has a different size.
const RadarGeometry = (() => {
  function project(map,x,y) {
    return [(x-map.x)/map.scale,(map.y-y)/map.scale];
  }
  function floor(map,z) {
    return map.split != null && z < map.split ? 'lower' : 'upper';
  }
  function fit(points,width,height) {
    const full = Math.min(width,height)/1024;
    if (!points.length) return {x:512,y:512,scale:full};
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for (const [x,y] of points) {
      x0=Math.min(x,x0); x1=Math.max(x,x1);
      y0=Math.min(y,y0); y1=Math.max(y,y1);
    }
    const scale=Math.max(full,Math.min((width-48)/Math.max(x1-x0,128),(height-56)/Math.max(y1-y0,128)));
    return {x:(x0+x1)/2,y:(y0+y1)/2,scale};
  }
  function zoom(view,x,y,scale) {
    return {x:view.x+x*(1/view.scale-1/scale),y:view.y+y*(1/view.scale-1/scale),scale};
  }
  function sample(track,index) {
    const j=index*5, values=track?.values;
    if (!values?.[j+4]) return null;
    return {x:values[j],y:values[j+1],z:values[j+2],yaw:values[j+3],team:values[j+4]};
  }
  return {project, floor, fit, zoom, sample};
})();
if (typeof module !== 'undefined') module.exports = RadarGeometry;
if (typeof window !== 'undefined') window.RadarGeometry = RadarGeometry;
