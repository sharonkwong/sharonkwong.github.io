import { useEffect, useMemo, useState } from "react";
import { Box, Button, Container, Flex, Heading, HStack, SimpleGrid, Text } from "@chakra-ui/react";
import {
    type Firestore, Timestamp, collection, getCountFromServer, getDocs, orderBy, query, where,
} from "firebase/firestore";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { TRACKED_HOSTS } from "./config";

// Chart and chrome colors: categorical slots 1–2 of the dataviz reference
// palette (validated as a pair on white) and its light-mode ink/grid steps.
const C = {
    views: "#2a78d6",
    visitors: "#eb6834",
    ink: "#0b0b0b",
    ink2: "#52514e",
    muted: "#898781",
    grid: "#e1e0d9",
    border: "rgba(11,11,11,0.10)",
};

const RANGES = [
    { days: 7, label: "7 days" },
    { days: 30, label: "30 days" },
    { days: 90, label: "90 days" },
    { days: 365, label: "1 year" },
];

interface AnalyticsEvent {
    type: "pageview" | "click";
    ts: Date;
    path: string;
    vid: string;
    ref?: string;
    device?: string;
    label?: string;
    href?: string;
    n?: number;
}

interface Totals {
    views: number;
    visitors: number;
}

const fmt = (n: number) => n.toLocaleString("en-US");

// Local calendar day, so "today" matches the viewer's clock.
function dayKey(d: Date) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function rangeStart(days: number) {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (days - 1));
    return d;
}

function shortDate(key: string) {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function ranked(counts: Map<string, number>) {
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value }));
}

function bump(counts: Map<string, number>, key: string, by = 1) {
    counts.set(key, (counts.get(key) ?? 0) + by);
}

function summarize(events: AnalyticsEvent[], days: number) {
    const start = rangeStart(days);
    const byDay = new Map<string, { views: number; visitors: Set<string> }>();
    for (let i = 0; i < days; i++) {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        byDay.set(dayKey(d), { views: 0, visitors: new Set() });
    }

    const visitors = new Set<string>();
    const pages = new Map<string, number>();
    const sources = new Map<string, number>();
    const devices = new Map<string, number>();
    const clicks = new Map<string, number>();
    const hrefs = new Map<string, string>();
    let views = 0;
    let clickTotal = 0;

    for (const e of events) {
        if (e.type === "pageview") {
            const day = byDay.get(dayKey(e.ts));
            if (day) {
                day.views += 1;
                day.visitors.add(e.vid);
            }
            views += 1;
            visitors.add(e.vid);
            bump(pages, e.path);
            bump(sources, !e.ref ? "Direct" : TRACKED_HOSTS.includes(e.ref) ? "Internal link" : e.ref);
            bump(devices, e.device === "mobile" ? "Mobile" : "Desktop");
        } else {
            const label = e.label || e.href || "(unlabeled)";
            const n = e.n ?? 1;
            bump(clicks, label, n);
            if (e.href) hrefs.set(label, e.href);
            clickTotal += n;
        }
    }

    return {
        series: [...byDay.entries()].map(([date, d]) => ({ date, views: d.views, visitors: d.visitors.size })),
        views,
        visitors: visitors.size,
        clickTotal,
        clicks: ranked(clicks).map((row) => ({ ...row, detail: hrefs.get(row.name) })),
        sources: ranked(sources),
        pages: ranked(pages),
        devices: ranked(devices),
    };
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <Box border="1px solid" borderColor={C.border} borderRadius="12px" p={5} bg="white">
            <Text fontSize="sm" fontWeight="600" color={C.ink} mb={4}>
                {title}
            </Text>
            {children}
        </Box>
    );
}

function StatTile({ label, value }: { label: string; value: number | undefined }) {
    return (
        <Box border="1px solid" borderColor={C.border} borderRadius="12px" px={5} py={4}>
            <Text fontSize="sm" color={C.ink2}>
                {label}
            </Text>
            <Text fontSize="3xl" fontWeight="600" color={C.ink} lineHeight="1.2" mt={1}>
                {value === undefined ? "–" : fmt(value)}
            </Text>
        </Box>
    );
}

// A ranked list with a thin bar per row: name, value, and share of the top row.
function RankedList({ rows, empty }: { rows: { name: string; value: number; detail?: string }[]; empty: string }) {
    if (rows.length === 0) {
        return <Text fontSize="sm" color={C.muted}>{empty}</Text>;
    }
    const max = rows[0].value;
    return (
        <Box as="ul" listStyleType="none">
            {rows.slice(0, 12).map((row) => (
                <Box as="li" key={row.name} mb={3} title={row.detail}>
                    <Flex justify="space-between" gap={4} fontSize="sm">
                        <Text color={C.ink} noOfLines={1} wordBreak="break-all">
                            {row.name}
                        </Text>
                        <Text color={C.ink} fontWeight="600" sx={{ fontVariantNumeric: "tabular-nums" }} flexShrink={0}>
                            {fmt(row.value)}
                        </Text>
                    </Flex>
                    <Box h="4px" mt={1} borderRadius="full" bg="#f0efec">
                        <Box h="100%" w={`${(row.value / max) * 100}%`} borderRadius="full" bg={C.views} />
                    </Box>
                </Box>
            ))}
        </Box>
    );
}

function LegendKey({ color, label }: { color: string; label: string }) {
    return (
        <HStack spacing={2}>
            <Box w="14px" h="2px" borderRadius="full" bg={color} />
            <Text fontSize="xs" color={C.ink2}>
                {label}
            </Text>
        </HStack>
    );
}

interface DashboardProps {
    db: Firestore;
    email: string;
    onSignOut: () => void;
}

export default function Dashboard({ db, email, onSignOut }: DashboardProps) {
    const [days, setDays] = useState(30);
    const [events, setEvents] = useState<AnalyticsEvent[] | null>(null);
    const [allTime, setAllTime] = useState<Totals>();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string>();

    // All-time totals come from count aggregations, which cost one read per
    // 1,000 matching events instead of reading every event ever recorded.
    useEffect(() => {
        const events = collection(db, "events");
        Promise.all([
            getCountFromServer(query(events, where("type", "==", "pageview"))),
            getCountFromServer(query(events, where("first", "==", true))),
        ])
            .then(([views, visitors]) => setAllTime({ views: views.data().count, visitors: visitors.data().count }))
            .catch((err) => setError(String(err?.message ?? err)));
    }, [db]);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        const q = query(
            collection(db, "events"),
            where("ts", ">=", Timestamp.fromDate(rangeStart(days))),
            orderBy("ts"),
        );
        getDocs(q)
            .then((snap) => {
                if (cancelled) return;
                setEvents(
                    snap.docs.map((doc) => {
                        const d = doc.data();
                        return { ...d, ts: (d.ts as Timestamp).toDate() } as AnalyticsEvent;
                    }),
                );
                setError(undefined);
            })
            .catch((err) => !cancelled && setError(String(err?.message ?? err)))
            .finally(() => !cancelled && setLoading(false));
        return () => {
            cancelled = true;
        };
    }, [db, days]);

    const s = useMemo(() => (events ? summarize(events, days) : null), [events, days]);

    return (
        <Container maxW="6xl" py={{ base: 6, md: 10 }} px={{ base: 4, md: 8 }}>
            <Flex justify="space-between" align={{ base: "flex-start", md: "center" }} gap={4} wrap="wrap" mb={6}>
                <Box>
                    <Heading as="h1" size="lg" color={C.ink}>
                        Site analytics
                    </Heading>
                    <Text fontSize="sm" color={C.muted} mt={1}>
                        sharonkwong.com · signed in as {email} · visits from this browser aren't counted
                    </Text>
                </Box>
                <Button size="sm" variant="outline" borderRadius="full" onClick={onSignOut}>
                    Sign out
                </Button>
            </Flex>

            <HStack spacing={2} mb={6} wrap="wrap">
                {RANGES.map((r) => (
                    <Button
                        key={r.days}
                        size="sm"
                        borderRadius="full"
                        variant={days === r.days ? "solid" : "ghost"}
                        bg={days === r.days ? "gray.900" : undefined}
                        color={days === r.days ? "white" : C.ink2}
                        _hover={{ bg: days === r.days ? "gray.800" : "gray.100" }}
                        onClick={() => setDays(r.days)}
                    >
                        Last {r.label}
                    </Button>
                ))}
            </HStack>

            {error && (
                <Box border="1px solid" borderColor="red.200" bg="red.50" borderRadius="12px" p={4} mb={6}>
                    <Text fontSize="sm" color="red.700">
                        Couldn't load analytics: {error}
                    </Text>
                </Box>
            )}

            <Box opacity={loading && s ? 0.5 : 1} transition="opacity 0.2s">
                <SimpleGrid columns={{ base: 2, md: 5 }} spacing={4} mb={6}>
                    <StatTile label="Page views, all time" value={allTime?.views} />
                    <StatTile label="Unique visitors, all time" value={allTime?.visitors} />
                    <StatTile label={`Page views, ${days}d`} value={s?.views} />
                    <StatTile label={`Unique visitors, ${days}d`} value={s?.visitors} />
                    <StatTile label={`Clicks, ${days}d`} value={s?.clickTotal} />
                </SimpleGrid>

                <Box mb={6}>
                    <Card title="Page views and unique visitors per day">
                        <HStack spacing={5} mb={3}>
                            <LegendKey color={C.views} label="Page views" />
                            <LegendKey color={C.visitors} label="Unique visitors" />
                        </HStack>
                        <Box h="280px">
                            <ResponsiveContainer width="100%" height="100%">
                                <LineChart data={s?.series ?? []} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                                    <CartesianGrid stroke={C.grid} vertical={false} />
                                    <XAxis
                                        dataKey="date"
                                        tickFormatter={shortDate}
                                        minTickGap={40}
                                        tick={{ fontSize: 12, fill: C.muted }}
                                        tickLine={false}
                                        axisLine={{ stroke: C.grid }}
                                    />
                                    <YAxis
                                        allowDecimals={false}
                                        width={40}
                                        tick={{ fontSize: 12, fill: C.muted }}
                                        tickLine={false}
                                        axisLine={false}
                                    />
                                    <Tooltip
                                        cursor={{ stroke: C.muted, strokeWidth: 1 }}
                                        content={({ active, payload, label }) =>
                                            active && payload?.length ? (
                                                <Box bg="white" border="1px solid" borderColor={C.border} borderRadius="8px" px={3} py={2} boxShadow="sm">
                                                    <Text fontSize="xs" color={C.muted} mb={1}>
                                                        {shortDate(String(label))}
                                                    </Text>
                                                    {payload.map((p) => (
                                                        <HStack key={String(p.dataKey)} spacing={2}>
                                                            <Box w="10px" h="2px" bg={p.color} />
                                                            <Text fontSize="sm" fontWeight="600" color={C.ink}>
                                                                {fmt(Number(p.value))}
                                                            </Text>
                                                            <Text fontSize="xs" color={C.ink2}>
                                                                {p.name}
                                                            </Text>
                                                        </HStack>
                                                    ))}
                                                </Box>
                                            ) : null
                                        }
                                    />
                                    <Line name="Page views" dataKey="views" type="monotone" stroke={C.views} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "white" }} isAnimationActive={false} />
                                    <Line name="Unique visitors" dataKey="visitors" type="monotone" stroke={C.visitors} strokeWidth={2} dot={false} activeDot={{ r: 4, strokeWidth: 2, stroke: "white" }} isAnimationActive={false} />
                                </LineChart>
                            </ResponsiveContainer>
                        </Box>
                        <Box as="details" mt={3} fontSize="sm" color={C.ink2}>
                            <Box as="summary" cursor="pointer" color={C.muted} fontSize="xs">
                                Daily numbers
                            </Box>
                            <Box as="table" mt={2} w="100%" sx={{ fontVariantNumeric: "tabular-nums", "td, th": { py: 1, pr: 4, textAlign: "left" } }}>
                                <thead>
                                    <tr>
                                        <th>Date</th>
                                        <th>Page views</th>
                                        <th>Unique visitors</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {[...(s?.series ?? [])].reverse().map((d) => (
                                        <tr key={d.date}>
                                            <td>{shortDate(d.date)}</td>
                                            <td>{fmt(d.views)}</td>
                                            <td>{fmt(d.visitors)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </Box>
                        </Box>
                    </Card>
                </Box>

                <SimpleGrid columns={{ base: 1, md: 2 }} spacing={6}>
                    <Card title="Clicks">
                        <RankedList rows={s?.clicks ?? []} empty="No clicks in this range yet." />
                    </Card>
                    <Card title="Where visitors came from">
                        <RankedList rows={s?.sources ?? []} empty="No visits in this range yet." />
                    </Card>
                    <Card title="Pages">
                        <RankedList rows={s?.pages ?? []} empty="No visits in this range yet." />
                    </Card>
                    <Card title="Devices">
                        <RankedList rows={s?.devices ?? []} empty="No visits in this range yet." />
                    </Card>
                </SimpleGrid>
            </Box>
        </Container>
    );
}
