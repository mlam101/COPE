package main

import (
	"strconv"
	"testing"
)

func TestLocalRecoveryInputs(t *testing.T) {
	s := judged(groundShot(100, 0.008, 0.008), 0, true)
	s.burstShot = 1
	s.stableStance = true
	for _, c := range []struct {
		duck        bool
		base, plain string
	}{{false, "0.00641", "0.368"}, {true, "0.00481", "0.305257"}} {
		s.ducking = c.duck
		row := map[string]string{}
		writeRecoveryInputs(row, s, nil, tm64)
		want, _ := strconv.ParseFloat(c.base, 32)
		base, err := strconv.ParseFloat(row["base"], 64)
		if err != nil || base != want || row["plain"] != c.plain || row["cycle_ticks"] != "7" || row["rate"] != "64" {
			t.Fatalf("unexpected AK-47 recovery inputs: %v", row)
		}
		if s.verdict != verdictAccurate {
			t.Fatal("the local export changed the reference verdict")
		}
	}
}

func TestLocalRecoveryGuards(t *testing.T) {
	s := judged(groundShot(100, 0.008, 0.008), 0, true)
	s.burstShot = 1
	row := map[string]string{}
	writeRecoveryInputs(row, s, nil, tm64)
	if row["recovery_skip"] != "stance" || row["base"] != "" {
		t.Fatal(row)
	}
	s.stableStance = true
	s.hasMoveTerm = false
	row = map[string]string{}
	writeRecoveryInputs(row, s, nil, tm64)
	if row["recovery_skip"] != "measurement" || row["base"] != "" {
		t.Fatal(row)
	}
	s.hasMoveTerm = true
	s.burstShot = 2
	row = map[string]string{}
	writeRecoveryInputs(row, s, nil, tm64)
	if len(row) != 0 {
		t.Fatal(row)
	}
}

func TestPredictionClockMapping(t *testing.T) {
	var p []byte
	for _, tick := range []int{91071, 91072, 91073, 91074, 91075} {
		p = appendPrediction(p, tick, 384)
	}
	if len(p) != 8 {
		t.Fatal("failed to compress", len(p))
	}
	x := mapPrediction(p, map[int]int{91071: 2, 91072: 3, 91074: 5, 91075: 6})
	if len(x) != 16 || x[0] != 2 || x[4] != 2 || x[8] != 5 || x[12] != 2 || x[6] != 128 || x[7] != 1 {
		t.Fatal(x)
	}
}
