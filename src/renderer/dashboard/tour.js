'use strict';
// A synthetic three-duel match, isolated from the real analysis, game controls and bookmarks.
(() => {
  const t = Experience.local;
  const demo = [
    {enemy:'Nova', won:true, speed:[165,137,104,64,28,5,0,20],shot:5},
    {enemy:'Rio', won:false, speed:[205,197,173,136,95,54,23,4],shot:3},
    {enemy:'Lyra', won:true, speed:[151,110,72,48,22,10,9,0],shot:6},
  ];
  let step = 0, selected = null;
  const next = $('goNext'), content = $('tourContent');
  function show() {
    content.replaceChildren();
    $('step').textContent = t("SAMPLE MATCH") + '   /   ' + (step+1) + ' · 4';
    $('goBack').disabled = !step;
    next.disabled = step < 3;
    next.textContent = step === 3 ? t("Finish") : t("Next");
    const title = (heading,description) => {
      $('tourTitle').textContent = t(heading);
      $('guideText').textContent = t(description);
    };
    function option(label,fn) {
      const button = node('button',label,'pick');
      button.onclick = () => fn(button);
      content.append(button);
    }
    if (step === 0) {
      title("Select Alex", "Explore DuelLens without a file or game. Choose the player to follow.");
      for (const name of ['Alex','Nova','Rio','Lyra']) option(name,b=>{
        if (name==='Alex') { step++; show(); } else b.textContent = name + t(" · Try Alex");
      });
    } else if (step === 1) {
      title("Find the lost duel", "Each row is a duel. Open the one Alex lost.");
      demo.forEach((d,i)=>option('#'+(i+1)+'   ·   '+d.enemy+'    '+(d.won?t("✓ Won"):t("✕ Lost")),b=>{
        if (d.won) { b.disabled = true; return; }
        selected = d; step++; show();
      }));
    } else if (step === 2) {
      title("Read the graph", "The white dot marks the first shot. Choose the matching description.");
      const y = n => 120-n*.45;
      const points = selected.speed.map((n,i)=>[12+i*62,y(n)].join(',')).join(' ');
      const graph = node('div');
      graph.innerHTML = '<svg aria-hidden="true" viewBox="0 0 460 135"><rect x="0" y="87" width="460" height="43" fill="#54c79b33"/><path d="M0 87H460" stroke="#62c497" stroke-dasharray="4 4"/><text x="355" y="105" fill="currentColor">73 u/s</text><polyline points="'+points+'" fill="none" stroke="var(--accent)" stroke-width="3"/><circle fill="white" r="6" cx="198" cy="'+y(selected.speed[selected.shot])+'"/><text x="209" y="50" fill="currentColor">136 u/s</text></svg>';
      content.append(graph, node('p',t("First shot at 136 u/s. Limit at 73 u/s.")));
      option(t("Shot below the limit"),b=>{b.textContent=t("136 is above 73. Try again.");});
      option(t("Shot above the limit"),()=>{step++;show();});
    } else {
      title("Explore your own match", "Alex was moving at 136 u/s. This number alone cannot explain the loss.");
      content.append(node('p',t("Pick a demo on Home. View the analysis without CS2, or open Steam and start replay mode from Duels.")));
    }
  }
  $('learn').onclick=()=>{ step=0;show();$('tour').showModal(); };
  $('goBack').onclick=()=>{ if (step) step--;show(); };
  next.onclick=()=>$('tour').close();
})();
