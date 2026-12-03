// /analytics — private dashboard for the events src/analytics/track.ts
// records. The page itself is public static HTML; the data is not:
// firestore.rules only lets OWNER_EMAIL (signed in with Google) read events.
// The email check here just decides what to render.
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Box, Button, ChakraProvider, Code, Flex, Heading, Spinner, Text, VStack } from "@chakra-ui/react";
import { FaGoogle } from "react-icons/fa";
import { initializeApp } from "firebase/app";
import { GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import theme from "../theme";
import Dashboard from "./Dashboard";
import { firebaseConfig, isConfigured, OPT_OUT_KEY, OWNER_EMAIL } from "./config";

const app = isConfigured ? initializeApp(firebaseConfig) : null;
const auth = app && getAuth(app);
const db = app && getFirestore(app);

function Centered({ children }: { children: React.ReactNode }) {
    return (
        <Flex minH="100vh" align="center" justify="center" px={4}>
            <VStack spacing={4} maxW="420px" textAlign="center">
                {children}
            </VStack>
        </Flex>
    );
}

function Analytics() {
    // undefined until Firebase reports the persisted session (or its absence).
    const [user, setUser] = useState<User | null | undefined>(undefined);
    const [signInError, setSignInError] = useState<string>();

    const signIn = () => {
        if (!auth) return;
        setSignInError(undefined);
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ login_hint: OWNER_EMAIL, prompt: "select_account" });
        signInWithPopup(auth, provider).catch((err) => {
            // Closing the popup isn't an error worth showing.
            if (err?.code !== "auth/popup-closed-by-user" && err?.code !== "auth/cancelled-popup-request") {
                setSignInError(String(err?.message ?? err));
            }
        });
    };

    useEffect(() => (auth ? onAuthStateChanged(auth, setUser) : undefined), []);

    const isOwner = user?.email === OWNER_EMAIL && user.emailVerified;

    useEffect(() => {
        if (!isOwner) return;
        try {
            localStorage.setItem(OPT_OUT_KEY, "1");
        } catch {
            // Storage blocked: the owner's visits from this browser will count.
        }
    }, [isOwner]);

    if (!auth || !db) {
        return (
            <Centered>
                <Heading size="md">Analytics isn't connected yet</Heading>
                <Text color="gray.500">
                    Fill in the Firebase web config in <Code>src/analytics/config.ts</Code> and redeploy.
                </Text>
            </Centered>
        );
    }

    if (user === undefined) {
        return (
            <Centered>
                <Spinner color="gray.400" />
            </Centered>
        );
    }

    if (!user) {
        return (
            <Centered>
                <Heading size="md">Site analytics</Heading>
                <Text color="gray.500">This page is private.</Text>
                <Button leftIcon={<FaGoogle />} onClick={signIn} colorScheme="gray" variant="outline" borderRadius="full">
                    Sign in with Google
                </Button>
                {signInError && (
                    <Text fontSize="sm" color="red.600">
                        Sign-in failed: {signInError}
                    </Text>
                )}
            </Centered>
        );
    }

    if (!isOwner) {
        return (
            <Centered>
                <Heading size="md">This page is private</Heading>
                <Text color="gray.500">
                    You're signed in as {user.email ?? "an account without an email"}, which doesn't have access.
                </Text>
                <Button onClick={() => signOut(auth)} variant="outline" borderRadius="full">
                    Sign out
                </Button>
            </Centered>
        );
    }

    return (
        <Box minH="100vh" bg="white">
            <Dashboard db={db} email={user.email ?? ""} onSignOut={() => signOut(auth)} />
        </Box>
    );
}

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <ChakraProvider theme={theme}>
            <Analytics />
        </ChakraProvider>
    </StrictMode>,
);
