import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, TextInput, Image, Pressable, StyleSheet, ScrollView, ActivityIndicator, Linking, useWindowDimensions } from 'react-native';
import { SvgXml } from 'react-native-svg';
import { Alert } from '../components/UI';
import { api, assetUrl } from '../api/client';
import { colors, shadows } from '../theme';
import { captureLocation, getDevice } from '../utils/loginContext';
import { BRAND_MARK as DEFAULT_MARK, DEFAULT_COVER, COVER } from '../utils/brand';

// The cover on the left and the brand mark come from utils/brand.js. The admin can replace the cover in Application Settings -> Login banner
// (it is always cut to COVER's shape there, so it fits) and the logo icon in Branding & Logos; those are the defaults.
const COVER_RATIO = COVER.ratio;

// Small inline icons (blue, like the design). `c` is the colour.
const svg = (c, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none">${body.replace(/\{c\}/g, c)}</svg>`;
const ICONS = {
  user: (c) => svg(c, '<circle cx="12" cy="8" r="4.3" fill="{c}"/><path d="M3.8 20.5c0-4.5 3.6-7.2 8.2-7.2s8.2 2.7 8.2 7.2z" fill="{c}"/>'),
  lock: (c) => svg(c, '<rect x="4.8" y="10.4" width="14.4" height="10.4" rx="2.6" fill="{c}"/><path d="M8 10.4V8a4 4 0 0 1 8 0v2.4" stroke="{c}" stroke-width="2.3" stroke-linecap="round"/>'),
  eye: (c) => svg(c, '<path d="M2.2 12S5.8 5.2 12 5.2 21.8 12 21.8 12 18.2 18.8 12 18.8 2.2 12 2.2 12z" stroke="{c}" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="12" r="3" fill="{c}"/>'),
  eyeOff: (c) => svg(c, '<path d="M2.2 12S5.8 5.2 12 5.2c2 0 3.7.7 5.2 1.7M21.8 12S18.2 18.8 12 18.8c-2 0-3.7-.7-5.2-1.7" stroke="{c}" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="3" fill="{c}"/><path d="M3.5 3.5l17 17" stroke="{c}" stroke-width="2.4" stroke-linecap="round"/>'),
  refresh: (c) => svg(c, '<path d="M20 11a8 8 0 0 0-14.6-3.6L3.5 9.5M4 13a8 8 0 0 0 14.6 3.6l1.9-2.1" stroke="{c}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.5 4.5v5h5M20.5 19.5v-5h-5" stroke="{c}" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>'),
  signIn: (c) => svg(c, '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" stroke="{c}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>'),
};
const Icon = ({ name, color, size = 22 }) => <SvgXml xml={ICONS[name](color)} width={size} height={size} />;

// A labelled input with an icon on the left (and an eye on the right for a password).
function Field({ label, icon, value, onChangeText, placeholder, secure = false, onSubmitEditing, autoFocus }) {
  const [show, setShow] = useState(false);
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: 8 }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={[styles.inputWrap, focus && styles.inputFocus]}>
        {icon ? <Icon name={icon} color={colors.primary} /> : null}
        <TextInput
          value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#94a3b8" style={styles.input}
          secureTextEntry={secure && !show} autoCapitalize="none" autoCorrect={false} autoFocus={autoFocus}
          onSubmitEditing={onSubmitEditing} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
        />
        {secure ? (
          <Pressable onPress={() => setShow((s) => !s)} hitSlop={10} accessibilityLabel={show ? 'Hide password' : 'Show password'}>
            <Icon name={show ? 'eye' : 'eyeOff'} color="#334155" />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

export default function LoginScreen({ onPending }) {
  const { width } = useWindowDimensions();
  const isWide = width >= 860;

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [captchaId, setCaptchaId] = useState(null);
  const [captchaSvg, setCaptchaSvg] = useState(null);
  // everything here comes from Application Settings (GET /api/settings/public): cover, logo icon, app name, support contact / email
  const [site, setSite] = useState({ banner: null, appName: '', mark: null, supportEmail: '', supportContact: '', locationMode: 'log' });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [hover, setHover] = useState(false);

  const loadCaptcha = useCallback(async () => {
    setCaptcha('');
    try {
      const { captchaId, svg } = await api.getCaptcha();
      setCaptchaId(captchaId); setCaptchaSvg(svg);
    } catch (e) { setError(e.message); }
  }, []);

  useEffect(() => { loadCaptcha(); }, [loadCaptcha]);
  useEffect(() => {
    api.publicSettings().then((s) => setSite({
      banner: s.loginBanner ? assetUrl(s.loginBanner) : null,
      appName: (s.app && s.app.appName) || '',
      mark: s.app && s.app.logoIcon ? assetUrl(s.app.logoIcon) : null,
      supportEmail: (s.app && s.app.supportEmail) || '',
      supportContact: (s.app && s.app.supportContact) || '',
      locationMode: (s.security && s.security.locationMode) || 'log',
    })).catch(() => {});
  }, []);

  const submit = async () => {
    setError(null);
    if (!username || !password || !captcha) { setError('Please fill in all fields.'); return; }
    setLoading(true);
    try {
      // location first (the browser / phone asks "Allow location" now), unless the admin switched it off
      const geo = site.locationMode === 'off' ? { status: 'not_asked' } : await captureLocation();
      const res = await api.login({ username, password, captchaId, captcha, geo, device: await getDevice() });
      onPending(res);
    } catch (e) { setError(e.message); loadCaptcha(); } finally { setLoading(false); }
  };

  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.page}>
      <View style={styles.wrap}>
        <View style={[styles.card, { flexDirection: isWide ? 'row' : 'column' }]}>
          {/* Left: the cover (customizable in Application Settings -> Login banner) */}
          {isWide && (
            <View style={styles.coverCol}>
              <Image source={site.banner ? { uri: site.banner } : DEFAULT_COVER} style={styles.cover} resizeMode="cover" />
            </View>
          )}

          {/* Right: form */}
          <View style={[styles.formCol, !isWide && { padding: 26 }]}>
            <View style={styles.brandRow}>
              <Image source={site.mark ? { uri: site.mark } : DEFAULT_MARK} style={styles.mark} resizeMode="contain" />
              <Text style={styles.brand} numberOfLines={1}>{site.appName || 'AEPS Portal'}</Text>
            </View>

            <Alert type="error">{error}</Alert>

            <Field label="Username" icon="user" value={username} onChangeText={setUsername} placeholder="Enter Username" autoFocus={isWide} />
            <Field label="Password" icon="lock" value={password} onChangeText={setPassword} placeholder="Enter Password" secure />

            <View style={styles.captchaRow}>
              <View style={styles.captchaBox}>
                {captchaSvg ? <SvgXml xml={captchaSvg} width={130} height={44} /> : <Text style={{ color: colors.muted }}>…</Text>}
              </View>
              <Pressable onPress={loadCaptcha} hitSlop={8} style={styles.reload} accessibilityLabel="New captcha">
                <Icon name="refresh" color={colors.primary} size={26} />
              </Pressable>
              <View style={[styles.inputWrap, { flex: 1, minWidth: 0 }]}>
                <TextInput
                  value={captcha} onChangeText={setCaptcha} placeholder="Enter the Captcha" placeholderTextColor="#94a3b8" style={styles.input}
                  autoCapitalize="none" autoCorrect={false} onSubmitEditing={submit}
                />
              </View>
            </View>

            <Pressable style={styles.forgot} onPress={() => setError('Password reset is not available yet.')}>
              <Text style={styles.forgotText}>Forgot Password ?</Text>
            </Pressable>

            <Pressable
              onPress={submit} disabled={loading} onHoverIn={() => setHover(true)} onHoverOut={() => setHover(false)}
              style={[styles.submit, hover && { backgroundColor: colors.primaryDark }, loading && { opacity: 0.8 }]}
            >
              {loading ? <ActivityIndicator color={colors.onPrimary} /> : (
                <>
                  <Icon name="signIn" color={colors.onPrimary} size={24} />
                  <Text style={styles.submitText}>Submit</Text>
                </>
              )}
            </Pressable>

            {site.locationMode !== 'off' ? <Text style={styles.consent}>For your security, your location, device and IP address are recorded when you sign in. Please allow location when asked.</Text> : null}

            <View style={styles.registerRow}>
              <Text style={styles.registerText}>Don't have an account yet? </Text>
              <Pressable onPress={() => setError('Registration is not available yet.')}>
                <Text style={styles.registerLink}>Register Here</Text>
              </Pressable>
            </View>
          </View>
        </View>

        {/* Footer: the support details saved in Application Settings (a line with no value is left out) */}
        {site.supportEmail || site.supportContact ? (
          <View style={[styles.footer, { flexDirection: isWide ? 'row' : 'column' }]}>
            {site.supportEmail ? (
              <Text style={styles.footText}>Support Email: <Text style={styles.footStrong} onPress={() => Linking.openURL(`mailto:${site.supportEmail}`).catch(() => {})}>{site.supportEmail}</Text></Text>
            ) : <View />}
            {site.supportContact ? (
              <Text style={styles.footText}>Support Contact No: <Text style={styles.footStrong} onPress={() => Linking.openURL(`tel:${site.supportContact.replace(/[^+\d]/g, '')}`).catch(() => {})}>{site.supportContact}</Text></Text>
            ) : <View />}
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

const FIELD_H = 56;

const styles = StyleSheet.create({
  consent: { color: '#64748b', fontSize: 12, lineHeight: 17, textAlign: 'center', marginTop: 12 },
  scroll: { flex: 1, backgroundColor: '#dbeafe', backgroundImage: 'linear-gradient(135deg, #e0f2fe 0%, #bfdbfe 55%, #dbeafe 100%)' },
  page: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  wrap: { width: '100%', maxWidth: 1180, gap: 16 },
  card: {
    backgroundColor: '#fff', borderRadius: 28, overflow: 'hidden',
    shadowColor: '#1e3a8a', shadowOpacity: 0.18, shadowRadius: 30, shadowOffset: { width: 0, height: 16 }, elevation: 8,
    boxShadow: '0 18px 50px rgba(30,58,138,0.20)',
  },

  coverCol: { flex: 1.7, aspectRatio: COVER_RATIO },
  cover: { width: '100%', height: '100%' },

  formCol: { flex: 1, paddingHorizontal: 38, paddingVertical: 34, gap: 16, justifyContent: 'center', minWidth: 330 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 6 },
  mark: { width: 58, height: 58 },
  brand: { fontSize: 28, fontWeight: '800', color: '#0f172a', letterSpacing: -0.4, flexShrink: 1 },

  label: { fontSize: 16, fontWeight: '700', color: '#0f172a' },
  inputWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 12, height: FIELD_H, paddingHorizontal: 16, backgroundColor: '#fff',
    borderWidth: 1.5, borderColor: '#cbd5e1', borderRadius: 14,
  },
  inputFocus: { borderColor: colors.primary, boxShadow: `0 0 0 3px ${colors.primary}22` },
  input: { flex: 1, minWidth: 0, fontSize: 16, color: '#0f172a', outlineStyle: 'none', paddingVertical: 0, height: '100%' },

  captchaRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  captchaBox: { backgroundColor: '#e5e7eb', borderRadius: 12, paddingHorizontal: 8, height: FIELD_H, justifyContent: 'center', alignItems: 'center' },
  reload: { width: 38, height: FIELD_H, alignItems: 'center', justifyContent: 'center' },

  forgot: { alignSelf: 'flex-end', marginTop: -6 },
  forgotText: { color: colors.primary, fontWeight: '700', fontSize: 15 },

  submit: {
    height: FIELD_H, borderRadius: 16, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12,
    boxShadow: `0 10px 24px ${colors.primary}55`, ...shadows.sm,
  },
  submitText: { color: colors.onPrimary, fontSize: 19, fontWeight: '800', letterSpacing: 0.2 },

  registerRow: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', marginTop: 2 },
  registerText: { color: '#0f172a', fontSize: 15 },
  registerLink: { color: colors.primary, fontWeight: '700', fontSize: 15 },

  footer: { justifyContent: 'space-between', alignItems: 'center', gap: 6, paddingHorizontal: 6 },
  footText: { color: colors.text, fontSize: 13 },
  footStrong: { color: colors.primary, fontWeight: '700' },
});
