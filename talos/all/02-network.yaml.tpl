machine:
  certSANs:
    - 127.0.0.1 # KubePrism
    - {{ .Node.Host }}
    - {{ .Node.Host }}.home.arpa
---
apiVersion: v1alpha1
kind: ResolverConfig
searchDomains:
  disableDefault: true
nameservers:
  {{- range .Data.nameservers }}
  - address: {{ . }}
  {{- end }}
