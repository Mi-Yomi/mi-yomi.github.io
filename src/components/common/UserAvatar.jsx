import useVisibleImage from '../../hooks/useVisibleImage.js';
import { useApp } from '../../context/AppContext.jsx';

// A single profile image can be larger than the entire catalog. Only fetch a
// visible person's picture, once per signed-in session, even in a long thread.
export default function UserAvatar({ profile, className }) {
    const { loadAvatar, userProfile } = useApp();
    const id = profile?.id;
    const own = id && id === userProfile?.id;
    const immediate = own ? userProfile.avatar_url : profile?.avatar_url;
    const lazyId = !own && !immediate && profile?.has_avatar ? id : null;

    const [slot, picture] = useVisibleImage(lazyId, loadAvatar);
    const src = immediate || picture;
    return (
        <span className={className} ref={slot}>
            {src ? <img src={src} decoding="async" alt="" /> : profile?.username?.[0]?.toUpperCase() || '?'}
        </span>
    );
}
