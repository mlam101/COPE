// Local bridge. Reuse upstream's table definitions without writing CSVs or
// passing player names, demo paths and chat data back to the renderer.
package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"os"
	"strconv"
	"strings"
)

// Sorted runs of (server tick, run length, client lead in 1/256 tick).
// Do not interpolate over missing commands, including gaps between lives.
func appendPrediction(buf []byte, tick int, x uint32) []byte {
	if tick <= 0 || x > 32*256 {
		return buf
	}
	le := binary.LittleEndian
	if len(buf) > 0 {
		prev := buf[len(buf)-8:]
		n := le.Uint16(prev[4:])
		end := int(le.Uint32(prev)) + int(n)
		if tick < end {
			return buf
		}
		if tick == end && n < 65535 && uint32(le.Uint16(prev[6:])) == x {
			le.PutUint16(prev[4:], n+1)
			return buf
		}
	}
	buf = le.AppendUint32(buf, uint32(tick))
	buf = le.AppendUint16(buf, 1)
	return le.AppendUint16(buf, uint16(x))
}

func mapPrediction(buf []byte, snapshots map[int]int) []byte {
	out := make([]byte, 0, len(buf))
	le := binary.LittleEndian
	for len(buf) >= 8 {
		start, n, x := int(le.Uint32(buf)), int(le.Uint16(buf[4:])), uint32(le.Uint16(buf[6:]))
		for i := 0; i < n; i++ {
			if t := snapshots[start+i]; t > 0 && x > 0 {
				out = appendPrediction(out, t, x)
			}
		}
		buf = buf[8:]
	}
	return out
}

func writeDuelLens(path string) error {
	data, err := collectRecording(path, true)
	if err != nil {
		// Incompatible command streams should not disable shot analysis.
		data, err = collect(path)
		if err != nil {
			return err
		}
	}
	if data.truncated {
		return errors.New("incomplete CS2 demo")
	}
	r := analyze(data)
	cols := map[string]func(shotRow) string{}
	for _, field := range shotColumns {
		cols[field.name] = field.value
	}
	keys := strings.Fields("steamid tick weapon speed max_speed threshold scoped on_ground verdict verdict_source ms_stopped_before ms_too_early kept_moving burst_shot cause ms_since_cause hit hitgroup punched hit_punch_deg punch_too_early_ms duel game_inaccuracy game_spread ducking walking game_extra game_move_term")
	rows := make([]map[string]string, 0, len(data.shots))
	for _, sh := range data.shots {
		row := make(map[string]string, len(keys))
		for _, k := range keys {
			row[k] = cols[k](shotRow{sh, r})
		}
		if sh.hasSample {
			row["accuracy_mode"] = strconv.Itoa(sh.modeIndex)
			// Rounding speed to the CSV's two decimals distorts the onset at 34%.
			row["sample_speed"] = strconv.FormatFloat(sh.speed, 'g', -1, 64)
			row["stable_stance"] = flag01(sh.stableStance)
			row["within_limit"] = flag01(sh.speed <= sh.threshold)
		}
		writeRecoveryInputs(row, sh, data.tracks[sh.player], r.tm)
		rows = append(rows, row)
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]any{"rows": rows, "prediction": data.prediction})
}

// Keep the CSV verdict untouched. Only send the local model a usable baseline
// for ground-level burst openers with a measured, isolated weapon penalty.
func writeRecoveryInputs(row map[string]string, s *shot, track *track, tm timing) {
	if s.burstShot != 1 || (s.verdict != verdictAccurate && s.verdict != verdictRecovering) {
		return
	}
	if s.source != sourceGame || !s.fb.has || !s.hasMoveTerm || !s.hasPenaltyUsed ||
		!s.onGround || s.moveTerm > moveTermLimit || s.moveTerm < -moveTermLimit {
		row["recovery_skip"] = "measurement"
		return
	}
	if !s.stableStance {
		row["recovery_skip"] = "stance"
		return
	}
	w, k := s.weapon, s.modeIndex
	put := func(key string, v float64) { row[key] = strconv.FormatFloat(v, 'g', -1, 64) }
	put("penalty", s.penaltyUsed)
	put("base", w.baseInaccuracy(s.ducking, k))
	put("cost", w.fireInaccuracy(k))
	put("rate", tm.tickRate)
	put("cycle_ticks", float64(int(w.cycle[k]*tm.tickRate)+1))
	put("index", float64(s.fb.recoilIndex))
	rec := w.recovery
	put("start", float64(rec.transitionStartBullet))
	put("end", float64(rec.transitionEndBullet))
	if s.ducking {
		put("plain", rec.crouch)
		put("final", rec.crouchFinal)
	} else {
		put("plain", rec.stand)
		put("final", rec.standFinal)
	}
	// A transition is useful context, never a prerequisite or proof of cause.
	if s.cause != causeNone || track == nil {
		return
	}
	from := track.lifeFrom(s.tick, s.tick-tm.freshEventWindow)
	if s.previous != nil {
		from = max(from, s.previous.tick+1)
	}
	event, at := latestEvent(shooterStates(track, s, from-1), from, w.itemDefinitionIndex, track.step())
	if event != causeNone {
		row["recent_event"] = event.String()
		row["event_ms"] = msText(tm, s.tick-at)
	}
}
