apiVersion: v1alpha1
kind: KubeAPIServerConfig
certExtraSANs:
  - {{ .Data.vip }}
  - 127.0.0.1 # KubePrism
  - {{ .Data.apiDNS }}
