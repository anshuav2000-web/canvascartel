import { useEffect, useState, useRef } from "react";
import { useLocation } from "react-router-dom";
import { useTheme } from "next-themes";
import brandLogo from "@/assets/brand-logo.png";
import { 
  useSiteContent, 
  BrandingContent, 
  defaultBrandingContent,
  LoadingPageContent,
  defaultLoadingPageContent
} from "@/hooks/useSiteContent";

export const PageLoader = () => {
  const [isLoading, setIsLoading] = useState(false);
  const [isVisible, setIsVisible] = useState(false);
  const location = useLocation();
  const { resolvedTheme } = useTheme();
  const { data: branding, isLoading: isBrandingLoading } = useSiteContent<BrandingContent>('branding');
  const { data: loadingSettings, isLoading: isSettingsLoading } = useSiteContent<LoadingPageContent>('loading-page');
  
  // Track previous path to prevent double-render on same route
  const prevPathRef = useRef<string | null>(null);
  const isInitialMount = useRef(true);
  
  const siteName = branding?.siteName || defaultBrandingContent.siteName;
  const settings = loadingSettings || defaultLoadingPageContent;
  const isDark = resolvedTheme === 'dark';
  
  // Determine which logo to show based on settings and theme
  const getDisplayLogoUrl = () => {
    // If custom loading logo is enabled, use it (no theme variant for custom loading logo)
    if (settings.useCustomLogo && settings.customLogoUrl) {
      return settings.customLogoUrl;
    }

    // Otherwise use branding logo with theme awareness
    if (isDark && branding?.logoUrlDark) {
      return branding.logoUrlDark;
    }
    if (branding?.logoUrl) return branding.logoUrl;

    // Project default logo (bundled)
    return brandLogo;
  };

  const displayLogoUrl = getDisplayLogoUrl();

  useEffect(() => {
    // Don't show loader if disabled
    if (!settings.enabled) return;

    // Skip if the path hasn't actually changed (prevents double render)
    if (!isInitialMount.current && prevPathRef.current === location.pathname) {
      return;
    }

    isInitialMount.current = false;
    prevPathRef.current = location.pathname;

    // Show loader on initial load and route changes
    setIsLoading(true);
    setIsVisible(true);

    // Hard-capped duration: a misconfigured/huge CMS value must never trap
    // the UI in a loading state (valid range 250ms..2500ms, default 650ms).
    const rawDuration = Number(settings.duration);
    const durationMs = Number.isFinite(rawDuration) && rawDuration > 0
      ? Math.min(Math.max(rawDuration, 250), 2500)
      : 650;

    // Hide loader after configured duration
    const timer = setTimeout(() => {
      setIsLoading(false);
    }, durationMs);

    // Remove from DOM after animation
    const hideTimer = setTimeout(() => {
      setIsVisible(false);
    }, durationMs + 200);

    return () => {
      clearTimeout(timer);
      clearTimeout(hideTimer);
    };
  }, [location.pathname, settings.enabled, settings.duration]);

  if (!isVisible || !settings.enabled) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center transition-opacity duration-300 ${
        isLoading ? "opacity-100" : "opacity-0"
      }`}
      style={{
        backgroundColor: settings.backgroundColor || 'hsl(var(--background))'
      }}
    >
      <div className="flex flex-col items-center gap-6">
        {/* Logo (static, minimal — no rotating/pulsing background effects) */}
        {settings.showLogo && (
          <div className="relative flex items-center justify-center">
            <img
              src={displayLogoUrl || brandLogo}
              alt={siteName}
              className={`relative object-contain ${
                settings.logoSize === 'small' ? 'h-10 sm:h-12 max-w-[120px]' :
                settings.logoSize === 'large' ? 'h-20 sm:h-28 max-w-[280px]' :
                settings.logoSize === 'xlarge' ? 'h-28 sm:h-36 max-w-[360px]' :
                'h-16 sm:h-20 max-w-[200px]'
              }`}
            />
          </div>
        )}

        {/* Loading bar */}
        {settings.showLoadingBar && (
          <div className="w-32 sm:w-48 h-1 bg-secondary rounded-full overflow-hidden">
            <div className="h-full bg-primary rounded-full animate-loading-bar" />
          </div>
        )}

        {/* Loading text */}
        {settings.showLoadingText && (
          <p className="text-sm text-muted-foreground">
            {settings.loadingText}
          </p>
        )}
      </div>
    </div>
  );
};
