import React, { useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import Svg, {
  Circle,
  Defs,
  Line,
  LinearGradient,
  Path,
  Stop,
  Text as SvgText,
} from "react-native-svg";

import { COLORS, PARAM_META } from "../theme";

const METRIC_KEYS = ["temperature", "humidity", "soil_moisture", "light"];

export default function TrendChart({ history = [], forecast = null, targets = [] }) {
  const [selectedMetric, setSelectedMetric] = useState("temperature");
  const [chartWidth, setChartWidth] = useState(320);

  const meta = PARAM_META[selectedMetric];
  const targetCfg = targets.find((t) => t.parameter === selectedMetric);

  const forecastValue = useMemo(() => {
    if (!forecast) return null;
    if (selectedMetric === "temperature") return forecast.predicted_temperature;
    if (selectedMetric === "humidity") return forecast.predicted_humidity;
    if (selectedMetric === "soil_moisture") return forecast.predicted_soil_moisture;
    return null;
  }, [forecast, selectedMetric]);

  const points = useMemo(() => {
    const slice = history.slice(-36); // Last ~6 hours for crisp mobile readability
    return slice.map((r) => ({
      val: Number(r[selectedMetric]),
      ts: r.timestamp,
    }));
  }, [history, selectedMetric]);

  const chartHeight = 175;
  const padLeft = 40;
  const padRight = 24;
  const padTop = 16;
  const padBottom = 26;
  const plotW = Math.max(120, chartWidth - padLeft - padRight);
  const plotH = chartHeight - padTop - padBottom;

  const { minVal, maxVal, linePath, areaPath, coords, forecastCoord } = useMemo(() => {
    const vals = points.map((p) => p.val);
    if (forecastValue !== null) vals.push(forecastValue);
    if (targetCfg && selectedMetric !== "light") {
      vals.push(targetCfg.target_min, targetCfg.target_max);
    }
    if (vals.length === 0) {
      return {
        minVal: 0,
        maxVal: 100,
        linePath: "",
        areaPath: "",
        coords: [],
        forecastCoord: null,
      };
    }

    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const span = Math.max(hi - lo, selectedMetric === "light" ? 1000 : 4);
    lo -= span * 0.12;
    hi += span * 0.12;
    if (selectedMetric === "light") lo = Math.max(0, lo);

    const totalSlots = points.length + (forecastValue !== null ? 2 : 0);
    const xForIndex = (idx) =>
      padLeft + (totalSlots <= 1 ? plotW / 2 : (idx / (totalSlots - 1)) * plotW);
    const yForVal = (v) => padTop + plotH - ((v - lo) / (hi - lo)) * plotH;

    const mapped = points.map((p, i) => ({
      x: xForIndex(i),
      y: yForVal(p.val),
      val: p.val,
    }));

    const dLine = mapped
      .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
      .join(" ");

    const last = mapped[mapped.length - 1];
    const first = mapped[0];
    const dArea =
      mapped.length > 1
        ? `${dLine} L ${last.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} L ${first.x.toFixed(1)} ${(padTop + plotH).toFixed(1)} Z`
        : "";

    let fCoord = null;
    if (forecastValue !== null && mapped.length > 0) {
      fCoord = {
        x: xForIndex(totalSlots - 1),
        y: yForVal(forecastValue),
        prevX: last.x,
        prevY: last.y,
        val: forecastValue,
      };
    }

    return {
      minVal: lo,
      maxVal: hi,
      linePath: dLine,
      areaPath: dArea,
      coords: mapped,
      forecastCoord: fCoord,
    };
  }, [points, forecastValue, targetCfg, selectedMetric, plotW, plotH]);

  const yForRef = (val) => {
    if (maxVal === minVal) return padTop + plotH / 2;
    return padTop + plotH - ((val - minVal) / (maxVal - minVal)) * plotH;
  };

  const formatAxis = (v) =>
    selectedMetric === "light" ? `${Math.round(v / 1000)}k` : `${v.toFixed(0)}`;

  return (
    <View
      style={styles.card}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width - 28;
        if (w > 160) setChartWidth(w);
      }}
    >
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>6-Hour Trend & 60m Forecast</Text>
          <Text style={styles.subtitle}>
            Dashed lines show crop target band
          </Text>
        </View>
      </View>

      <View style={styles.pillRow}>
        {METRIC_KEYS.map((key) => {
          const active = key === selectedMetric;
          return (
            <TouchableOpacity
              key={key}
              onPress={() => setSelectedMetric(key)}
              style={[
                styles.pill,
                active && { backgroundColor: PARAM_META[key].color, borderColor: PARAM_META[key].color },
              ]}
            >
              <Text style={[styles.pillText, active && styles.pillTextActive]}>
                {PARAM_META[key].shortLabel}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {points.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>No readings available yet.</Text>
        </View>
      ) : (
        <Svg width={chartWidth} height={chartHeight}>
          <Defs>
            <LinearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0" stopColor={meta.color} stopOpacity="0.28" />
              <Stop offset="1" stopColor={meta.color} stopOpacity="0.02" />
            </LinearGradient>
          </Defs>

          {/* Grid lines */}
          {[0, 0.5, 1].map((frac) => {
            const val = minVal + (maxVal - minVal) * (1 - frac);
            const y = padTop + plotH * frac;
            return (
              <React.Fragment key={frac}>
                <Line
                  x1={padLeft}
                  y1={y}
                  x2={padLeft + plotW}
                  y2={y}
                  stroke="#E5ECE8"
                  strokeWidth="1"
                />
                <SvgText
                  x={padLeft - 6}
                  y={y + 4}
                  fontSize="10"
                  fill={COLORS.textMuted}
                  textAnchor="end"
                >
                  {formatAxis(val)}
                </SvgText>
              </React.Fragment>
            );
          })}

          {/* Target max & min reference lines */}
          {targetCfg && targetCfg.target_max <= maxVal && targetCfg.target_max >= minVal && (
            <Line
              x1={padLeft}
              y1={yForRef(targetCfg.target_max)}
              x2={padLeft + plotW}
              y2={yForRef(targetCfg.target_max)}
              stroke={COLORS.advisory}
              strokeWidth="1.2"
              strokeDasharray="4,4"
            />
          )}
          {targetCfg &&
            targetCfg.target_min > 0 &&
            targetCfg.target_min <= maxVal &&
            targetCfg.target_min >= minVal && (
              <Line
                x1={padLeft}
                y1={yForRef(targetCfg.target_min)}
                x2={padLeft + plotW}
                y2={yForRef(targetCfg.target_min)}
                stroke={COLORS.primaryBright}
                strokeWidth="1.2"
                strokeDasharray="4,4"
              />
            )}

          {areaPath ? <Path d={areaPath} fill="url(#areaGrad)" /> : null}
          {linePath ? (
            <Path d={linePath} stroke={meta.color} strokeWidth="2.4" fill="none" />
          ) : null}

          {coords.length > 0 && (
            <Circle
              cx={coords[coords.length - 1].x}
              cy={coords[coords.length - 1].y}
              r="4"
              fill={meta.color}
            />
          )}

          {/* 60-min ML Forecast projection */}
          {forecastCoord && (
            <>
              <Line
                x1={forecastCoord.prevX}
                y1={forecastCoord.prevY}
                x2={forecastCoord.x}
                y2={forecastCoord.y}
                stroke={COLORS.primary}
                strokeWidth="2"
                strokeDasharray="4,3"
              />
              <Circle
                cx={forecastCoord.x}
                cy={forecastCoord.y}
                r="5"
                fill={COLORS.surface}
                stroke={COLORS.primary}
                strokeWidth="2.5"
              />
              <SvgText
                x={forecastCoord.x - 4}
                y={Math.max(12, forecastCoord.y - 9)}
                fontSize="10"
                fontWeight="700"
                fill={COLORS.primary}
                textAnchor="end"
              >
                +60m: {selectedMetric === "light" ? Math.round(forecastCoord.val) : forecastCoord.val.toFixed(1)}
              </SvgText>
            </>
          )}

          <SvgText x={padLeft} y={chartHeight - 6} fontSize="10" fill={COLORS.textMuted}>
            -6h
          </SvgText>
          <SvgText
            x={padLeft + plotW}
            y={chartHeight - 6}
            fontSize="10"
            fill={COLORS.textMuted}
            textAnchor="end"
          >
            {forecastCoord ? "Now → +60m" : "Now"}
          </SvgText>
        </Svg>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },
  title: {
    fontSize: 16,
    fontWeight: "700",
    color: COLORS.text,
  },
  subtitle: {
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  pillRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 10,
  },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
  },
  pillText: {
    fontSize: 12,
    fontWeight: "600",
    color: COLORS.textMuted,
  },
  pillTextActive: {
    color: "#FFFFFF",
  },
  emptyBox: {
    height: 120,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyText: {
    color: COLORS.textMuted,
    fontSize: 13,
  },
});
