/*
 * PDMaker — 자동 타일 (47타일 블롭 · 16타일): 칠한 칸의 이웃(8방향)을 보고 타일셋 묶음에서 그림 칸을 고름
 *   편집기 editor/renderer/js/autotile.js 와 같은 표 · 같은 규칙 (회귀 테스트가 두 쪽의 결과를 비교함)
 *   world.json userTiles[]  autotile "47" | "16" · x · y (묶음의 왼쪽 위 칸) · autoGroup (같은 값끼리 이어짐) · autoEdge (맵 밖 = 이어짐, 기본 true)
 *   47 = 8×6 칸 (GameMaker "Auto Tile Templates" 47 순서) · 16 = 4×4 칸 (N 1 + E 2 + S 4 + W 8)
 *   MakerUserTiles.finish 가 레이어마다 모은 칸 (칸 → 타일 id) 으로 frame 을 고름 — 층 전체에서 이웃을 보므로 방 템플릿끼리도 이어짐
 */
package com.shatteredpixel.shatteredpixeldungeon.pdmaker;

import com.badlogic.gdx.utils.JsonValue;

import java.util.Map;

public class MakerAutoTile {

	public static final int N = 1, E = 2, S = 4, W = 8, NE = 16, SE = 32, SW = 64, NW = 128;

	/** 타일 정의의 자동 타일 종류: "47" · "16" · null (보통 타일) */
	public static String kind(JsonValue d) {
		if (d == null) return null;
		JsonValue v = d.get("autotile");
		if (v == null || v.isNull()) return null;
		String s = v.isNumber() ? String.valueOf(v.asInt()) : v.asString();
		return "47".equals(s) || "16".equals(s) ? s : null;
	}
	public static int cols(String kind) { return "16".equals(kind) ? 4 : 8; }

	/** 8방향 이웃 비트 → 47 순서 번호 0..46 (autotile.js index47 과 같음) */
	public static int index47(int m) {
		boolean n = (m & N) != 0, e = (m & E) != 0, s = (m & S) != 0, w = (m & W) != 0;
		int tl = n && w && (m & NW) == 0 ? 1 : 0, tr = n && e && (m & NE) == 0 ? 1 : 0, br = s && e && (m & SE) == 0 ? 1 : 0, bl = s && w && (m & SW) == 0 ? 1 : 0;
		int open = (n ? 0 : 1) + (e ? 0 : 1) + (s ? 0 : 1) + (w ? 0 : 1);
		if (open == 0) return tl + tr * 2 + br * 4 + bl * 8;
		if (open == 1) {
			if (!w) return 16 + tr + br * 2;
			if (!n) return 20 + br + bl * 2;
			if (!e) return 24 + bl + tl * 2;
			return 28 + tl + tr * 2;
		}
		if (open == 2) {
			if (!w && !e) return 32;
			if (!n && !s) return 33;
			if (!n && !w) return 34 + br;
			if (!n && !e) return 36 + bl;
			if (!s && !e) return 38 + tl;
			return 40 + tr;
		}
		if (open == 3) return s ? 42 : e ? 43 : n ? 44 : 45;
		return 46;
	}
	public static int index16(int m) { return m & 15; }

	static String base(String id) { if (id == null) return ""; int k = id.indexOf('#'); return k >= 0 ? id.substring(0, k) : id; }
	static String group(JsonValue d) { return d == null ? "" : d.getString("autoGroup", "").trim(); }

	/** 이웃 칸의 타일이 이 자동 타일과 이어지는지 */
	static boolean joins(JsonValue d, String id, String other) {
		if (other == null || other.isEmpty()) return false;
		String a = base(id), b = base(other);
		if (a.equals(b)) return true;
		String g = group(d);
		return !g.isEmpty() && g.equals(group(MakerUserTiles.def(b)));
	}

	/** 칸 cell 의 이웃 비트 — cells = 그 레이어의 칸 → 타일 id */
	public static int mask(JsonValue d, String id, Map<Integer, String> cells, int cell, int w, int h) {
		int x = cell % w, y = cell / w, m = 0;
		boolean edge = d == null || d.getBoolean("autoEdge", true);
		int[][] dirs = { { 0, -1, N }, { 1, 0, E }, { 0, 1, S }, { -1, 0, W }, { 1, -1, NE }, { 1, 1, SE }, { -1, 1, SW }, { -1, -1, NW } };
		for (int[] dd : dirs) {
			int xx = x + dd[0], yy = y + dd[1];
			boolean on = xx < 0 || yy < 0 || xx >= w || yy >= h ? edge : joins(d, id, cells.get(yy * w + xx));
			if (on) m |= dd[2];
		}
		return m;
	}

	/** 그릴 그림 칸 { x, y } (size 단위) */
	public static int[] cell(JsonValue d, String id, Map<Integer, String> cells, int cell, int w, int h) {
		String k = kind(d);
		int m = mask(d, id, cells, cell, w, h), idx = "16".equals(k) ? index16(m) : index47(m), c = cols(k);
		return new int[]{ d.getInt("x", 0) + idx % c, d.getInt("y", 0) + idx / c };
	}
}
