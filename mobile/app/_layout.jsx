import { useEffect } from 'react';
import { Stack, Redirect, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { View, Text, Pressable, ActivityIndicator, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../providers/AuthProvider';
import { DataProvider } from '../providers/DataProvider';
import { SocialProvider } from '../providers/SocialProvider';
import { theme } from '../theme';

SplashScreen.preventAutoHideAsync();

function RootNavigator() {
    const { user, loading, userApproved, sessionError, restoreSession, logout } = useAuth();
    const segments = useSegments();
    const inAuth = segments[0] === '(auth)';

    useEffect(() => {
        if (!loading) SplashScreen.hideAsync();
    }, [loading]);

    useEffect(() => {
        const t = setTimeout(() => SplashScreen.hideAsync(), 800);
        return () => clearTimeout(t);
    }, []);

    if (loading) {
        return (
            <View style={styles.loader}>
                <ActivityIndicator size="large" color={theme.accent} />
            </View>
        );
    }

    if (sessionError) return (
        <View style={styles.loader}>
            <Text style={styles.message}>Не удалось загрузить профиль</Text>
            <Pressable onPress={restoreSession}><Text style={styles.action}>Повторить</Text></Pressable>
            <Pressable onPress={logout}><Text style={styles.action}>Выйти</Text></Pressable>
        </View>
    );
    if (!user && (!inAuth || segments[1] === 'pending')) return <Redirect href="/(auth)/login" />;
    if (user && !userApproved && segments[1] !== 'pending') return <Redirect href="/(auth)/pending" />;
    if (userApproved && inAuth) return <Redirect href="/(tabs)" />;

    return (
        <Stack screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.bg },
            animation: 'slide_from_right',
        }}>
            <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="details/[type]/[id]" />
            <Stack.Screen name="player" options={{ animation: 'slide_from_bottom', gestureEnabled: false, presentation: 'fullScreenModal' }} />
            <Stack.Screen name="search" options={{ animation: 'fade', presentation: 'modal' }} />
            <Stack.Screen name="mood" options={{ animation: 'fade', presentation: 'modal' }} />
            <Stack.Screen name="friend-profile" />
        </Stack>
    );
}

function AccountSession() {
    const { userApproved, user } = useAuth();
    return (
        <DataProvider key={userApproved ? user.id : 'guest'}>
            <SocialProvider>
                <StatusBar style="light" />
                <RootNavigator />
            </SocialProvider>
        </DataProvider>
    );
}

export default function RootLayout() {
    return (
        <GestureHandlerRootView style={styles.root}>
            <SafeAreaProvider>
                <AuthProvider>
                    <AccountSession />
                </AuthProvider>
            </SafeAreaProvider>
        </GestureHandlerRootView>
    );
}

const styles = StyleSheet.create({
    message: { color: theme.text, marginBottom: 16 },
    action: { color: theme.text, padding: 16, fontWeight: '700' },
    root: { flex: 1, backgroundColor: theme.bg },
    loader: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.bg },
});
