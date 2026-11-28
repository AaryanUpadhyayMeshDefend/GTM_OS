export type SourceSeedSpec = {
  name: string;
  source_type:
    | "rss"
    | "atom"
    | "rss_query"
    | "json_cisa_kev"
    | "json_nvd"
    | "json_ransomware_live"
    | "json_ransomlook"
    | "json_ransomwatch"
    | "json_hibp"
    | "json_gdelt"
    | "json_hn"
    | "json_mastodon"
    | "sec_edgar"
    | "html_cert_in"
    | "html_hhs_ocr"
    | "json_ioda"
    | "json_cloudflare_radar";
  url: string;
  layer: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  tier: 1 | 2 | 3;
  country_focus: "GLOBAL" | "IN" | "US" | "UK" | "EU" | "AU" | "CA" | "JP";
  lang: string;
  is_active: boolean;
  requires_attribution?: string;
  commercial_restricted?: boolean;
};

/** Complete 7-layer cyber incident source catalog (Global + India + USA). */
export const DEFAULT_INCIDENT_SOURCES: SourceSeedSpec[] = [
  // Layer 1: Cyber News RSS (Global + India + USA)
  { name: "BleepingComputer", source_type: "rss", url: "https://www.bleepingcomputer.com/feed/", layer: 1, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "The Hacker News", source_type: "rss", url: "https://feeds.feedburner.com/TheHackersNews", layer: 1, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "The Record", source_type: "rss", url: "https://therecord.media/feed", layer: 1, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "SecurityWeek", source_type: "rss", url: "https://www.securityweek.com/feed/", layer: 1, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Dark Reading", source_type: "rss", url: "https://www.darkreading.com/rss.xml", layer: 1, tier: 1, country_focus: "US", lang: "en", is_active: true },
  { name: "Krebs on Security", source_type: "rss", url: "https://krebsonsecurity.com/feed/", layer: 1, tier: 1, country_focus: "US", lang: "en", is_active: true },
  { name: "CyberScoop", source_type: "rss", url: "https://cyberscoop.com/feed/", layer: 1, tier: 2, country_focus: "US", lang: "en", is_active: true },
  { name: "Infosecurity Magazine", source_type: "rss", url: "https://www.infosecurity-magazine.com/rss/news/", layer: 1, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Help Net Security", source_type: "rss", url: "https://www.helpnetsecurity.com/feed/", layer: 1, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Security Affairs", source_type: "rss", url: "https://securityaffairs.com/feed", layer: 1, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Cybersecurity Dive", source_type: "rss", url: "https://www.cybersecuritydive.com/feeds/news/", layer: 1, tier: 1, country_focus: "US", lang: "en", is_active: true },
  { name: "The Register Security", source_type: "atom", url: "https://www.theregister.com/security/headlines.atom", layer: 1, tier: 2, country_focus: "UK", lang: "en", is_active: true },
  { name: "DataBreaches.net", source_type: "rss", url: "https://www.databreaches.net/feed/", layer: 1, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Hackread", source_type: "rss", url: "https://www.hackread.com/feed/", layer: 1, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "The Cyber Express", source_type: "rss", url: "https://thecyberexpress.com/feed/", layer: 1, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "ET CISO Top Stories (India)", source_type: "rss", url: "https://ciso.economictimes.indiatimes.com/rss/topstories", layer: 1, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "ET CISO Data Breaches (India)", source_type: "rss", url: "https://ciso.economictimes.indiatimes.com/rss/data-breaches", layer: 1, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "GBHackers on Security", source_type: "rss", url: "https://gbhackers.com/feed/", layer: 1, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "MediaNama (India)", source_type: "rss", url: "https://www.medianama.com/feed/", layer: 1, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "Inc42 (India)", source_type: "rss", url: "https://inc42.com/feed/", layer: 1, tier: 2, country_focus: "IN", lang: "en", is_active: true },
  { name: "TechGig Cybersecurity (India)", source_type: "rss", url: "https://techgig.com/rss/cybersecurity", layer: 1, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "CSO Online (US)", source_type: "rss", url: "https://www.csoonline.com/feed/", layer: 1, tier: 2, country_focus: "US", lang: "en", is_active: true },
  { name: "SC Media US (via News Query)", source_type: "rss_query", url: "https://news.google.com/rss/search?q=site:scworld.com+(breach+OR+ransomware+OR+cyber+OR+vulnerability)+when:7d&hl=en-US&gl=US&ceid=US:en", layer: 1, tier: 2, country_focus: "US", lang: "en", is_active: true },

  // Layer 2: Official, Government & Mandatory Disclosures
  { name: "CISA KEV Catalog", source_type: "json_cisa_kev", url: "https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json", layer: 2, tier: 1, country_focus: "US", lang: "en", is_active: true },
  { name: "CISA Advisories", source_type: "rss", url: "https://www.cisa.gov/cybersecurity-advisories/all.xml", layer: 2, tier: 1, country_focus: "US", lang: "en", is_active: true },
  { name: "NVD CVE 2.0 API", source_type: "json_nvd", url: "https://services.nvd.nist.gov/rest/json/cves/2.0", layer: 2, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "CERT-In Advisories (India)", source_type: "html_cert_in", url: "https://www.cert-in.org.in/s2cMainServlet?pageid=PUBWEL01", layer: 2, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "NCSC UK Alerts", source_type: "rss", url: "https://www.ncsc.gov.uk/api/1/services/v1/all-rss-feed.xml", layer: 2, tier: 2, country_focus: "UK", lang: "en", is_active: true },
  { name: "CERT-EU Advisories", source_type: "rss", url: "https://cert.europa.eu/publications/security-advisories-rss", layer: 2, tier: 2, country_focus: "EU", lang: "en", is_active: true },
  { name: "CERT-FR Alerts", source_type: "rss", url: "https://www.cert.ssi.gouv.fr/feed/", layer: 2, tier: 2, country_focus: "EU", lang: "fr", is_active: true },
  { name: "JPCERT/CC Alerts", source_type: "atom", url: "https://blogs.jpcert.or.jp/en/atom.xml", layer: 2, tier: 2, country_focus: "JP", lang: "en", is_active: true },
  { name: "ACSC Australia", source_type: "rss", url: "https://www.cyber.gov.au/about-us/view-all-content/alerts-and-advisories/rss", layer: 2, tier: 2, country_focus: "AU", lang: "en", is_active: false },
  { name: "CCCS Canada", source_type: "rss", url: "https://www.cyber.gc.ca/api/cccs/rss/v1/get?feed=alerts_advisories&lang=en", layer: 2, tier: 2, country_focus: "CA", lang: "en", is_active: true },
  { name: "SEC EDGAR Form 8-K Item 1.05", source_type: "sec_edgar", url: "https://efts.sec.gov/LATEST/search-index?q=%22Item+1.05%22&forms=8-K", layer: 2, tier: 1, country_focus: "US", lang: "en", is_active: true },
  { name: "HHS OCR Healthcare Breaches (US)", source_type: "rss_query", url: "https://news.google.com/rss/search?q=(%22HHS%22+OR+%22HIPAA%22)+%22data+breach%22+healthcare+when:7d&hl=en-US&gl=US&ceid=US:en", layer: 2, tier: 1, country_focus: "US", lang: "en", is_active: true },
  { name: "HHS OCR Direct Portal (JSF)", source_type: "html_hhs_ocr", url: "https://ocrportal.hhs.gov/ocr/breach/breach_report.jsf", layer: 2, tier: 3, country_focus: "US", lang: "en", is_active: false },

  // Layer 3: Ransomware Leak Trackers
  { name: "ransomware.live Global", source_type: "json_ransomware_live", url: "https://api.ransomware.live/v2/recentvictims", layer: 3, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true, requires_attribution: "Source: ransomware.live", commercial_restricted: true },
  { name: "ransomware.live India (IN)", source_type: "json_ransomware_live", url: "https://api.ransomware.live/v2/countryvictims/IN", layer: 3, tier: 1, country_focus: "IN", lang: "en", is_active: true, requires_attribution: "Source: ransomware.live", commercial_restricted: true },
  { name: "ransomware.live USA (US)", source_type: "json_ransomware_live", url: "https://api.ransomware.live/v2/countryvictims/US", layer: 3, tier: 1, country_focus: "US", lang: "en", is_active: true, requires_attribution: "Source: ransomware.live", commercial_restricted: true },
  { name: "Ransomlook.io Recent", source_type: "json_ransomlook", url: "https://www.ransomlook.io/api/recent", layer: 3, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true, requires_attribution: "Source: RansomLook" },
  { name: "Ransomwatch Tracker", source_type: "json_ransomwatch", url: "https://raw.githubusercontent.com/joshhighet/ransomwatch/main/posts.json", layer: 3, tier: 3, country_focus: "GLOBAL", lang: "en", is_active: false, requires_attribution: "Source: Ransomwatch" },

  // Layer 4: Breach Databases
  { name: "Have I Been Pwned Breaches", source_type: "json_hibp", url: "https://haveibeenpwned.com/api/v3/breaches", layer: 4, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true, requires_attribution: "Source: Have I Been Pwned (CC BY 4.0)" },

  // Layer 5: Vendor Threat Intelligence Blogs (mostly threat_report)
  { name: "Microsoft Security Blog", source_type: "rss", url: "https://www.microsoft.com/en-us/security/blog/feed/", layer: 5, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Google Cloud Threat Intelligence", source_type: "rss", url: "https://cloudblog.withgoogle.com/topics/threat-intelligence/rss/", layer: 5, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Cisco Talos Intelligence", source_type: "rss", url: "https://blog.talosintelligence.com/rss/", layer: 5, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Palo Alto Unit 42", source_type: "rss", url: "https://unit42.paloaltonetworks.com/feed/", layer: 5, tier: 1, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "CrowdStrike Blog", source_type: "rss", url: "https://www.crowdstrike.com/en-us/blog/feed/", layer: 5, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "ESET WeLiveSecurity", source_type: "rss", url: "https://www.welivesecurity.com/en/rss/feed/", layer: 5, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Kaspersky Securelist", source_type: "rss", url: "https://securelist.com/feed/", layer: 5, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Check Point Research", source_type: "rss", url: "https://research.checkpoint.com/feed/", layer: 5, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "SentinelLabs", source_type: "rss", url: "https://www.sentinelone.com/labs/feed/", layer: 5, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Sophos Threat News", source_type: "rss", url: "https://news.sophos.com/en-us/category/threat-research/feed/", layer: 5, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Volexity Threat Intel", source_type: "rss", url: "https://www.volexity.com/feed/", layer: 5, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Seqrite Threat Intel (India)", source_type: "rss", url: "https://www.seqrite.com/blog/feed/", layer: 5, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "CloudSEK Threat Intel (India)", source_type: "rss", url: "https://www.cloudsek.com/blog/rss.xml", layer: 5, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "CyRAACS Security Blog (India)", source_type: "rss", url: "https://cyraacs.com/feed/", layer: 5, tier: 2, country_focus: "IN", lang: "en", is_active: true },
  { name: "Kratikal Blog (India)", source_type: "rss", url: "https://kratikal.com/blog/feed/", layer: 5, tier: 2, country_focus: "IN", lang: "en", is_active: true },
  { name: "The Cyber Blog India", source_type: "rss", url: "https://cyberblogindia.in/feed/", layer: 5, tier: 2, country_focus: "IN", lang: "en", is_active: true },

  // Layer 6: Catch-All Long-Tail & Community Signals
  { name: "GDELT DOC 2.0 Cyber News", source_type: "json_gdelt", url: "https://api.gdeltproject.org/api/v2/doc/doc?query=(ransomware+OR+%22data+breach%22+OR+cyberattack+OR+%22security+breach%22)&mode=artlist&maxrecords=50&timespan=24h&format=json", layer: 6, tier: 3, country_focus: "GLOBAL", lang: "en", is_active: false },
  { name: "Google News: Global Ransomware & Breaches", source_type: "rss_query", url: "https://news.google.com/rss/search?q=(ransomware+OR+%22data+breach%22+OR+cyberattack)+when:1d&hl=en-US&gl=US&ceid=US:en", layer: 6, tier: 3, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Google News: India Cyber Incidents", source_type: "rss_query", url: "https://news.google.com/rss/search?q=(ransomware+OR+%22data+breach%22+OR+cyberattack+OR+hacked)+India+when:2d&hl=en-IN&gl=IN&ceid=IN:en", layer: 6, tier: 2, country_focus: "IN", lang: "en", is_active: true },
  { name: "Google News: India Breaches & Ransomware (24h)", source_type: "rss_query", url: "https://news.google.com/rss/search?q=(%22data+breach%22+OR+%22cyberattack%22+OR+%22ransomware%22)+India+when:1d&hl=en-IN&gl=IN&ceid=IN:en", layer: 6, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "Google News: CERT-In & India Company Leaks (24h)", source_type: "rss_query", url: "https://news.google.com/rss/search?q=(%22CERT-In%22+OR+%22data+leak%22)+India+company+when:1d&hl=en-IN&gl=IN&ceid=IN:en", layer: 6, tier: 1, country_focus: "IN", lang: "en", is_active: true },
  { name: "Google News: Cyber Press Breaches Archive", source_type: "rss_query", url: "https://news.google.com/rss/search?q=(site:bleepingcomputer.com+OR+site:therecord.media+OR+site:securityweek.com+OR+site:darkreading.com)+(%22data+breach%22+OR+ransomware+OR+cyberattack+OR+hacked)+when:7d&hl=en-US&gl=US&ceid=US:en", layer: 6, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Google News: USA Breaches & Disclosures", source_type: "rss_query", url: "https://news.google.com/rss/search?q=(%22data+breach%22+OR+ransomware+OR+%22Item+1.05%22)+US+when:1d&hl=en-US&gl=US&ceid=US:en", layer: 6, tier: 3, country_focus: "US", lang: "en", is_active: true },
  { name: "Reddit r/cybersecurity", source_type: "rss", url: "https://www.reddit.com/r/cybersecurity/new/.rss", layer: 6, tier: 3, country_focus: "GLOBAL", lang: "en", is_active: false },
  { name: "Reddit r/netsec", source_type: "rss", url: "https://www.reddit.com/r/netsec/new/.rss", layer: 6, tier: 3, country_focus: "GLOBAL", lang: "en", is_active: false },
  { name: "Reddit r/blueteamsec", source_type: "rss", url: "https://www.reddit.com/r/blueteamsec/new/.rss", layer: 6, tier: 3, country_focus: "GLOBAL", lang: "en", is_active: false },
  { name: "Hacker News Security Signals", source_type: "json_hn", url: "https://hn.algolia.com/api/v1/search_by_date?query=ransomware&tags=story&hitsPerPage=20", layer: 6, tier: 3, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Mastodon Cybersecurity Tag", source_type: "rss", url: "https://mastodon.social/tags/cybersecurity.rss", layer: 6, tier: 3, country_focus: "GLOBAL", lang: "en", is_active: true },
  { name: "Risky Bulletin (risky.biz)", source_type: "rss", url: "https://risky.biz/feeds/risky-business/", layer: 6, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: true },

  // Layer 7: Internet-Level Events & Outages
  { name: "IODA Internet Outage Alerts", source_type: "json_ioda", url: "https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts", layer: 7, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: false },
  { name: "Cloudflare Radar Outages", source_type: "json_cloudflare_radar", url: "https://api.cloudflare.com/client/v4/radar/annotations/outages?limit=20", layer: 7, tier: 2, country_focus: "GLOBAL", lang: "en", is_active: false },
];
