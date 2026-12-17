# Expo exposes optional APIs for Install Referrer and remote push. This local-only
# build calls neither and disables the remote messaging entry points in the manifest.
-dontwarn com.android.installreferrer.api.InstallReferrerClient
-dontwarn com.android.installreferrer.api.InstallReferrerClient$Builder
-dontwarn com.android.installreferrer.api.InstallReferrerStateListener
-dontwarn com.google.firebase.analytics.connector.AnalyticsConnector
-dontwarn com.google.firebase.datatransport.TransportBackend
