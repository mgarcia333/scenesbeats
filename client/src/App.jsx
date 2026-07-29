import React, { useRef } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Header from './components/Header';
import Navbar from './components/Navbar';
import Home from './views/Home';
import Community from './views/Community';
import Search from './views/Search';
import Profile from './views/Profile';
import Recommendations from './views/Recommendations';
import Settings from './views/Settings';
import Login from './views/Login';
import Register from './views/Register';
import ListView from './views/ListView';
import Lists from './views/Lists';
import ItemDetail from './views/ItemDetail';
import UserProfile from './views/UserProfile';
import Chat from './views/Chat';
import ToastSystem from './components/ToastSystem';
import { GoogleOAuthProvider } from '@react-oauth/google';
import { AuthProvider, useAuth } from './context/AuthContext';
import { socialApi, spotifyApi } from './api';
import { usePolling } from './hooks/usePolling';
import './index.css';
import './i18n';

/**
 * PrivateRoute: redirects to /login if user is not authenticated.
 * Returns a minimal inline loader during auth check to avoid blanking the page.
 */
const PrivateRoute = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return (
    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '200px' }}>
      <div className="loader" style={{ width: '32px', height: '32px' }}></div>
    </div>
  );
  return isAuthenticated ? children : <Navigate to="/login" replace />;
};

function App() {
  const googleClientId = "708004000165-6ub0a6r0cselkeutlsl714kcqgndoal3.apps.googleusercontent.com"; 

  return (
    <GoogleOAuthProvider clientId={googleClientId}>
      <AuthProvider>
        <Router>
          <NotificationHandler />
          <NowPlayingReporter />
          <ToastSystem />
          <MainLayout />
        </Router>
      </AuthProvider>
    </GoogleOAuthProvider>
  );
}

const MainLayout = () => {
    const { isAuthenticated, loading } = useAuth();

    // Always show the full chrome (Header + Navbar) if authenticated,
    // even during re-auth checks (e.g. after Spotify OAuth redirect).
    // Only show the full-screen loading spinner on the very first app load.
    if (loading && !isAuthenticated) {
        return (
            <div className="loading-screen">
                <div className="loader"></div>
            </div>
        );
    }

    return (
        <div className={`app-container ${!isAuthenticated ? 'no-ui' : ''}`}>
            {isAuthenticated && <Header />}
            <main className="main-content">
                <Routes>
                    {/* Public or Guarded routes */}
                    <Route path="/" element={isAuthenticated ? <Home /> : <Login />} />
                    <Route path="/search" element={isAuthenticated ? <Search /> : <Navigate to="/" />} />
                    <Route path="/community" element={isAuthenticated ? <Community /> : <Navigate to="/" />} />
                    <Route path="/recommendations" element={isAuthenticated ? <Recommendations /> : <Navigate to="/" />} />
                    <Route path="/login" element={<Login />} />
                    <Route path="/register" element={<Register />} />

                    {/* Protected routes */}
                    <Route path="/profile" element={
                        <PrivateRoute>
                            <Profile />
                        </PrivateRoute>
                    } />
                    <Route path="/settings" element={
                        <PrivateRoute>
                            <Settings />
                        </PrivateRoute>
                    } />
                    <Route path="/lists" element={
                        <PrivateRoute>
                            <Lists />
                        </PrivateRoute>
                    } />
                    <Route path="/list/:id" element={
                        <PrivateRoute>
                            <ListView />
                        </PrivateRoute>
                    } />
                    <Route path="/chat/:friendId" element={
                        <PrivateRoute>
                            <Chat />
                        </PrivateRoute>
                    } />
                    <Route path="/movie/:id" element={
                        <PrivateRoute>
                            <ItemDetail type="movie" />
                        </PrivateRoute>
                    } />
                    <Route path="/song/:id" element={
                        <PrivateRoute>
                            <ItemDetail type="song" />
                        </PrivateRoute>
                    } />
                    <Route path="/user/:id" element={
                        <PrivateRoute>
                            <UserProfile />
                        </PrivateRoute>
                    } />
                </Routes>
            </main>
            {isAuthenticated && <Navbar />}
        </div>
    );
};

const NOTIFICATION_POLL_MS = 20000;

/**
 * Polls for new friend requests / accepted requests and fires the same
 * toasts the old Socket.io "friend_request"/"friend_accepted" pushes did.
 * "user_status" (online/offline) had no listener doing anything with it —
 * dropped, see the migration plan for the online-status replacement
 * (users.last_seen_at, checked where presence is actually shown).
 */
const NotificationHandler = () => {
    const { user } = useAuth();
    const seenPendingIds = useRef(new Set());
    const seenAcceptedIds = useRef(new Set());
    const isFirstRun = useRef(true);

    usePolling(async () => {
        if (!user) return;

        try {
            const [pendingRes, activitiesRes] = await Promise.all([
                socialApi.getPendingRequests(user.id),
                socialApi.getActivities(),
            ]);

            if (!isFirstRun.current) {
                pendingRes.data.forEach((request) => {
                    if (!seenPendingIds.current.has(request.id)) {
                        window.dispatchEvent(new CustomEvent('toast', {
                            detail: {
                                title: 'Nueva solicitud',
                                message: `${request.sender?.name} quiere ser tu amigo`,
                                type: 'friend_request'
                            }
                        }));
                    }
                });
            }
            seenPendingIds.current = new Set(pendingRes.data.map((request) => request.id));

            const acceptedForMe = activitiesRes.data.filter(
                (activity) => activity.type === 'friend_added' && activity.subject_id === user.id
            );
            if (!isFirstRun.current) {
                acceptedForMe.forEach((activity) => {
                    if (!seenAcceptedIds.current.has(activity.id)) {
                        window.dispatchEvent(new CustomEvent('toast', {
                            detail: {
                                title: '¡Solicitud aceptada!',
                                message: `${activity.data?.friend_name} ahora es tu amigo`,
                                type: 'friend_accepted'
                            }
                        }));
                    }
                });
            }
            acceptedForMe.forEach((activity) => seenAcceptedIds.current.add(activity.id));

            isFirstRun.current = false;
        } catch (err) {
            console.error('Notification polling failed:', err);
        }
    }, user ? NOTIFICATION_POLL_MS : null, [user?.id]);

    return null;
};

const NOW_PLAYING_PING_MS = 15000;

/**
 * Replaces the old server-side SpotifyMonitor (Node polled every connected
 * user's Spotify token and broadcast the result via Socket.io). Now each
 * browser reports its own status directly — see worker/routes/nowPlaying.js.
 */
const NowPlayingReporter = () => {
    const { user, spotifyConnected } = useAuth();

    usePolling(async () => {
        if (!user || !spotifyConnected) return;

        try {
            const res = await spotifyApi.getCurrentlyPlaying();
            const isPlaying = !!res.data?.is_playing;
            const item = res.data?.item;

            await spotifyApi.pingNowPlaying({
                is_playing: isPlaying,
                track: isPlaying && item ? {
                    id: item.id,
                    name: item.name,
                    artist: item.artists?.[0]?.name,
                    artwork: item.album?.images?.[0]?.url,
                    spotify_url: item.external_urls?.spotify,
                } : null,
            });
        } catch (err) {
            console.warn('Now-playing ping failed:', err);
        }
    }, (user && spotifyConnected) ? NOW_PLAYING_PING_MS : null, [user?.id, spotifyConnected]);

    return null;
};

export default App;
