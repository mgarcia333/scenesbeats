import React, { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { socialApi, favoritesApi, movieApi, spotifyApi } from '../api';
import { useAuth } from '../context/AuthContext';
import { usePolling } from '../hooks/usePolling';
import {
  UserPlus, Check, Clock, Film, Music,
  ChevronLeft, Star, List as ListIcon, Circle, Radio,
  Mail, Flame
} from 'lucide-react';
import HorizontalScroll from '../components/HorizontalScroll';
import LoadingDots from '../components/LoadingDots';

const NOW_PLAYING_POLL_MS = 15000;
import { MovieCard, SongCard } from '../components/Cards';

const UserProfile = () => {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  
  const [profileUser, setProfileUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [friendStatus, setFriendStatus] = useState('none');
  const [loadingAction, setLoadingAction] = useState(false);
  
  // Design mirror states
  const [friendsList, setFriendsList] = useState([]);
  const [loadingFriends, setLoadingFriends] = useState(false);
  const [lbMovies, setLbMovies] = useState([]);
  const [loadingLB, setLoadingLB] = useState(false);
  const [recentSongs, setRecentSongs] = useState([]); // We'll try to show these if available
  const [loadingHistory, setLoadingHistory] = useState(false);

  const friendsRef = useRef(null);
  const listsRef = useRef(null);
  const tastesRef = useRef(null);

  const scrollToSection = (ref) => {
    if (ref.current) {
      ref.current.scrollIntoView({ behavior: 'smooth' });
    }
  };
  
  // Real-time activity
  const [currentlyPlaying, setCurrentlyPlaying] = useState(null);

  useEffect(() => {
    fetchProfile();
    fetchFriends();
    fetchRecentSongs();
  }, [id]);

  // Replaces the old Socket.io "user_activity_update" push — polls this
  // user's self-reported now-playing status (see spotifyApi.getNowPlaying
  // and the "ping" call in App.jsx-adjacent Spotify polling).
  usePolling(async () => {
    if (!id) return;
    try {
      const res = await spotifyApi.getNowPlaying(id);
      setCurrentlyPlaying(res.data?.is_playing ? res.data.track : null);
    } catch (err) {
      console.error('Error fetching now-playing status:', err);
    }
  }, id ? NOW_PLAYING_POLL_MS : null, [id]);

  const fetchProfile = async () => {
    setLoading(true);
    try {
      const response = await socialApi.getUserProfile(id);
      const userData = response.data;
      setProfileUser(userData);
      
      // Load Letterboxd if present
      if (userData.letterboxd_username) {
        fetchLetterboxd(userData.letterboxd_username);
      }

      // Check friendship status with current user
      checkFriendship();
    } catch (err) {
      console.error("Error fetching user profile:", err);
    } finally {
      setLoading(false);
    }
  };

  const fetchRecentSongs = async () => {
    setLoadingHistory(true);
    try {
      const res = await socialApi.getUserActivities(id);
      const tracks = (res.data || [])
        .filter(a => a.type === 'spotify_track')
        .map(a => ({
          id: a.data.id,
          name: a.data.name,
          artist: a.data.artist,
          artwork: a.data.artwork,
          spotify_url: a.data.spotify_url
        }));
      setRecentSongs(tracks);
    } catch (err) {
      console.error("Error fetching recent songs history:", err);
    } finally {
      setLoadingHistory(false);
    }
  };

  const fetchFriends = async () => {
    setLoadingFriends(true);
    try {
      // New endpoint I added to Laravel
      const res = await socialApi.getFriends(id);
      setFriendsList(res.data || []);
    } catch (err) {
      console.error("Error fetching friends circle:", err);
    } finally {
      setLoadingFriends(false);
    }
  };

  const fetchLetterboxd = async (username) => {
    setLoadingLB(true);
    try {
      const res = await movieApi.getLetterboxd(username);
      setLbMovies(res.data || []);
    } catch (err) {
      console.error("Error fetching Letterboxd history:", err);
    } finally {
      setLoadingLB(false);
    }
  };

  const checkFriendship = async () => {
    try {
      const friendsRes = await socialApi.getFriends(currentUser.id);
      const isFriend = (friendsRes.data || []).some(f => String(f.id) === String(id));
      
      if (isFriend) {
        setFriendStatus('accepted');
      } else {
        const pendingRes = await socialApi.getPendingRequests(currentUser.id);
        const sentPending = (pendingRes.data || []).some(r => String(r.recipient_id) === String(id));
        if (sentPending) setFriendStatus('pending');
      }
    } catch (err) {
      console.warn("Friendship check error:", err);
    }
  };

  const handleAddFriend = async () => {
    setLoadingAction(true);
    try {
      // The recipient's own App-level polling (see App.jsx NotificationHandler)
      // picks up the new pending request within its interval — no push needed.
      await socialApi.sendRequest({
        sender_id: currentUser.id,
        recipient_id: id
      });
      setFriendStatus('pending');
    } catch (err) {
      console.error("Error sending friend request:", err);
    } finally {
      setLoadingAction(false);
    }
  };

  // --- Mirror Design Components (Read Only) ---

  const ReadOnlyFavoriteSlot = ({ type, position }) => {
    const fav = (profileUser.favorites || []).find(f => f.type === type && f.position === position);
    const isPerson = type === 'actor_fav' || type === 'director_fav' || type === 'artist_fav';
    const isMedia = type === 'movie_fav' || type === 'song_fav' || type === 'album_fav';
    
    if (fav) {
      return (
        <div className={`fav-slot-item ${isPerson ? 'person' : ''} ${isMedia ? 'media' : ''}`}>
          <img src={fav.image_url || 'https://placehold.co/80/1a1a1a/ffffff?text=?'} alt="" className="fav-slot-img" />
        </div>
      );
    }

    return (
      <div className={`fav-slot-item empty ${isPerson ? 'person' : ''} ${isMedia ? 'media' : ''}`} style={{ cursor: 'default' }}>
      </div>
    );
  };

  const ReadOnlyGustoSection = ({ title, type, icon: IconComponent }) => {
    return (
      <div className="gusto-category">
        <h3 className="gusto-category-title">
          <IconComponent size={14} /> <span>{title}</span>
        </h3>
        <div className="gusto-row">
          {[1, 2, 3, 4].map(pos => <ReadOnlyFavoriteSlot key={`${type}-${pos}`} type={type} position={pos} />)}
        </div>
      </div>
    );
  };

  if (loading) return (
    <div className="loader-container">
      <LoadingDots />
    </div>
  );

  if (!profileUser) return (
    <div className="view-container">
      <button className="lv-back-btn" onClick={() => navigate(-1)} style={{ marginBottom: '1.5rem' }}>
        <ChevronLeft size={20} />
      </button>
      <div className="empty-state">
        <h2>{t('profile.userNotFound')}</h2>
      </div>
    </div>
  );

  return (
    <div className="view-container profile-view animate-fadeIn">
      {/* Header with back button */}
      <div className="profile-top-bar">
        <button className="profile-back-btn" onClick={() => navigate(-1)}>
          <ChevronLeft size={20} />
        </button>
        <h2 className="profile-title-mobile">{t('profile.viewProfile')}</h2>
        <div style={{ width: 20 }} /> {/* Spacer */}
      </div>

      {/* ── Profile header (Mirror) ── */}
      <div className="profile-header">
        <div 
          className="profile-avatar-wrapper" 
          onClick={() => navigate(`/user/${id}`, { replace: true })}
          style={{ cursor: 'pointer' }}
        >
          <img 
            src={profileUser.avatar || `https://ui-avatars.com/api/?name=${profileUser.name}`} 
            className="profile-avatar-large" 
            alt={profileUser.name}
          />
        </div>

        <div className="profile-info-main">
          <h2 className="profile-name-large">{profileUser.name}</h2>
          
          <div className="profile-stats">
            <div className="stat-item" onClick={() => scrollToSection(tastesRef)} style={{ cursor: 'pointer' }}>
              <span className="stat-value">{(profileUser.favorites || []).length}</span>
              <span className="stat-label">{t('profile.myTastes')}</span>
            </div>
            <div className="stat-item" onClick={() => scrollToSection(listsRef)} style={{ cursor: 'pointer' }}>
              <span className="stat-value">{(profileUser.lists || []).length}</span>
              <span className="stat-label">{t('common.lists')}</span>
            </div>
            <div className="stat-item" onClick={() => scrollToSection(friendsRef)} style={{ cursor: 'pointer' }}>
              <span className="stat-value">{friendsList.length}</span>
              <span className="stat-label">{t('profile.friends')}</span>
            </div>
          </div>

          <div className="profile-actions-row" style={{ marginTop: '1.25rem' }}>
            {friendStatus === 'accepted' ? (
              <div className="status-badge">
                <Check size={16} /> <span>{t('common.friends')}</span>
              </div>
            ) : friendStatus === 'pending' ? (
              <div className="status-badge pending">
                <Clock size={16} /> <span>{t('social.pending')}</span>
              </div>
            ) : (
              <button 
                className="btn-primary-solid" 
                onClick={handleAddFriend}
                disabled={loadingAction}
              >
                {loadingAction ? <LoadingDots className="compact" /> : <UserPlus size={18} />}
                <span>{t('social.addFriend')}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Now Playing (SOCKET SYNC) */}
      {currentlyPlaying && (
        <div className="now-playing-bar" style={{ marginBottom: '2rem' }}>
          <Music size={16} className="np-icon" />
          <div className="np-track-info">
            <span className="np-track-name">{currentlyPlaying.name}</span>
            <span className="np-artist-name">{currentlyPlaying.artist}</span>
          </div>
          <div className="live-indicator">
             <div className="live-dot" />
             <span>{t('common.live')}</span>
          </div>
        </div>
      )}

      {/* ── My Tastes (Favorites) ── */}
      <section className="feed-section" ref={tastesRef}>
        <h2 className="section-title">{t('profile.myTastes')}</h2>
        <div className="gustos-container">
          <ReadOnlyGustoSection title={t('profile.movies')} type="movie_fav" icon={Film} />
          <ReadOnlyGustoSection title={t('profile.songs')} type="song_fav" icon={Music} />
          <ReadOnlyGustoSection title={t('profile.albums')} type="album_fav" icon={Radio} />
          <ReadOnlyGustoSection title={t('profile.artists')} type="artist_fav" icon={Music} />
          <ReadOnlyGustoSection title={t('profile.actors')} type="actor_fav" icon={Star} />
          <ReadOnlyGustoSection title={t('profile.directors')} type="director_fav" icon={Circle} />
        </div>
      </section>

      {/* ── Recent Music (Spotify History) ── */}
      <section className="feed-section">
        <h2 className="section-title">Música: Escuchado hace poco</h2>
        {loadingHistory ? (
          <div className="loading-inline"><LoadingDots className="mini-loader" /></div>
        ) : (
          <HorizontalScroll>
            {recentSongs.map((song, idx) => (
              <SongCard key={`${song.id}-${idx}`} song={song} />
            ))}
            {recentSongs.length === 0 && <p className="text-muted small">No hay actividad reciente.</p>}
          </HorizontalScroll>
        )}
      </section>

      {/* ── Friends Circle (Social Network) ── */}
      <section className="feed-section" ref={friendsRef}>
        <h2 className="section-title">{t('social.friendsCircle')} ({friendsList.length})</h2>
        {friendsList.length > 0 ? (
          <HorizontalScroll>
            {friendsList.map(friend => (
              <Link
                to={`/user/${friend.id}`}
                key={friend.id} 
                className="friend-circle-item" 
                style={{ cursor: 'pointer', textDecoration: 'none', color: 'inherit' }}
              >
                <img src={friend.avatar || `https://ui-avatars.com/api/?name=${friend.name}`} alt="" className="friend-avatar-circle" />
                <span className="friend-name-small">{friend.name}</span>
              </Link>
            ))}
          </HorizontalScroll>
        ) : (
          <p className="text-muted small">Aún no tiene amigos.</p>
        )}
      </section>

      {/* ── Public Lists ── */}
      <section className="feed-section" ref={listsRef}>
        <h2 className="section-title">{t('profile.publicLists')} ({(profileUser.lists || []).length})</h2>
        <HorizontalScroll>
          {(profileUser.lists || []).map(list => (
            <Link
              to={`/list/${list.id}`}
              key={list.id}
              className="activity-card"
              style={{ flex: '0 0 160px', height: '100px', cursor: 'pointer', textDecoration: 'none', color: 'inherit', display: 'flex', flexDirection: 'column', padding: '12px' }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                <ListIcon size={16} color="var(--primary-color)" />
                <span className="small font-bold" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{list.name}</span>
              </div>
              <div className="text-muted small">{list.items_count || 0} {(list.items_count === 1 ? t('common.item') : t('common.items')) || 'elementos'}</div>
            </Link>
          ))}
          {(profileUser.lists || []).length === 0 && (
             <p className="text-muted small">{t('profile.noPublicLists')}</p>
          )}
        </HorizontalScroll>
      </section>

      {/* ── External History (Letterboxd) ── */}
      {profileUser.letterboxd_username && (
        <section className="feed-section">
          <h2 className="section-title">Cine: Visto hace poco</h2>
          {loadingLB ? (
            <div className="loading-inline"><LoadingDots className="mini-loader" /></div>
          ) : (
            <HorizontalScroll>
              {lbMovies.map((movie, idx) => (
                <MovieCard key={`${movie.id}-${idx}`} movie={movie} />
              ))}
              {lbMovies.length === 0 && <p className="text-muted small">No hay actividad reciente.</p>}
            </HorizontalScroll>
          )}
        </section>
      )}

      {/* ── Connections ── */}
      <section className="feed-section">
        <h2 className="section-title">{t('profile.connections')}</h2>
        <div style={{ display: 'flex', gap: '1rem' }}>
          {profileUser.spotify_id && (
            <div className="connection-badge connected">
              <Music size={14} /> <span>Spotify</span>
              <Check size={12} />
            </div>
          )}
          {profileUser.letterboxd_username && (
            <div className="connection-badge connected lb">
              <Film size={14} /> <span>Letterboxd</span>
              <Check size={12} />
            </div>
          )}
        </div>
      </section>
    </div>
  );
};

export default UserProfile;

