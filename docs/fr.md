# SmartEVSE

Suivez et pilotez une borne de recharge libre **SmartEVSE v3** depuis Gladys, en local, par son
**API REST** : mode de charge, voiture branchée, état de la charge, courant proposé, puissance,
courant par phase, énergie de la session et compteur d'énergie (avec un compteur de borne),
température et erreurs ; changer de mode (Arrêt, Normal, Solaire, Intelligent, Pause) et forcer le
courant de charge.

> **Développée sans le matériel : vos retours sont les bienvenus.** L'intégration suit le code du
> micrologiciel lui-même (`/settings` de SmartEVSE 3.x) et a été testée contre une SmartEVSE
> simulée, pas une vraie. Dites ce qui marche et ce qui ne marche pas sur le
> [dépôt GitHub](https://github.com/guim31/gladys-smartevse/issues).

## Prérequis

- Une **SmartEVSE v3** (Stegen Electronics ou montée soi-même) en micrologiciel **3.x**, le
  [micrologiciel communautaire](https://github.com/dingo35/SmartEVSE-3.5) ou
  [celui de Stegen](https://github.com/SmartEVSE/SmartEVSE-3). La version 3.6 ou plus récente est
  conseillée.
- La SmartEVSE sur le même réseau local que Gladys (Wi-Fi ou Ethernet), avec une **adresse IP
  fixe** (réservation DHCP dans votre box). Sa page web, `http://<adresse>/`, doit s'ouvrir depuis
  un autre ordinateur.
- Pour les modes **Intelligent** et **Solaire**, un **compteur réseau** réglé sur la SmartEVSE (dans
  son menu). Pour la puissance et les énergies, un **compteur de borne** (EV meter).
- Ni compte ni cloud : l'API REST de la SmartEVSE n'a pas de mot de passe.

## Configuration

Dans Gladys, ouvrez **Intégrations → SmartEVSE → Configuration** :

| Champ                              | Que saisir                                                  |
| ---------------------------------- | ----------------------------------------------------------- |
| Adresse IP de la SmartEVSE         | l'adresse fixe de la SmartEVSE, par ex. `192.0.2.30`        |
| Intervalle de rafraîchissement     | 10, 15, 30 ou 60 secondes                                   |
| Langue des noms de fonctionnalités | noms des fonctionnalités d'un nouvel appareil, et des états |

Un port autre que 80 se met après l'adresse (`192.0.2.30:8080`). Enregistrez, puis utilisez
**Tester la connexion** : elle affiche le numéro de série et le micrologiciel de la SmartEVSE.
Ajoutez ensuite la SmartEVSE depuis l'onglet **Découverte**.

## Rafraîchissement

L'intégration lit `GET /settings` toutes les 10 secondes par défaut : une petite requête au serveur
web de la SmartEVSE. Seules les valeurs qui changent partent vers Gladys, plus toutes les valeurs
toutes les 6 heures. Quand la SmartEVSE ne répond plus, l'appareil passe **En ligne** à 0, l'état à
**Ne répond pas**, et la page de configuration explique pourquoi ; une ligne dans les logs au
premier échec, une au retour.

## L'appareil borne

| Fonctionnalité                                      | Type dans Gladys                                 |
| --------------------------------------------------- | ------------------------------------------------ |
| Mode (commande)                                     | texte : liste de choix                           |
| État de charge (en charge, en pause, connectée...)  | borne de recharge : état de la charge            |
| État du connecteur (disponible, occupé, en défaut…) | borne de recharge : état du connecteur           |
| Voiture branchée                                    | véhicule électrique : branché                    |
| Courant proposé                                     | véhicule électrique : courant de charge (A)      |
| Courant forcé (commande)                            | véhicule électrique : courant cible (A)          |
| Puissance de charge ¹                               | puissance (W)                                    |
| Courant L1, L2, L3 ¹                                | courant (A)                                      |
| Énergie de la session ¹                             | véhicule électrique : énergie de la charge (kWh) |
| Compteur d'énergie ¹                                | index d'énergie (kWh) : tableau de bord Énergie  |
| Température de la borne                             | température de l'appareil (°C)                   |
| État, Erreur                                        | texte                                            |
| En ligne                                            | entrée binaire                                   |

¹ Seulement avec un compteur de borne réglé sur la SmartEVSE : sans lui le micrologiciel renvoie
des zéros, et ces fonctionnalités ne sont pas créées. Le compteur d'énergie apparaît dès que le
compteur a donné son index : cliquez sur **Mettre à jour** dans l'onglet Découverte pour ajouter une fonctionnalité apparue après l'appareil.

Le courant proposé est celui que la SmartEVSE offre à la voiture (son signal pilote), quoi qu'il le
fixe : le mode, le partage de puissance ou le courant forcé. L'appareil repose sur le numéro de
série de la SmartEVSE : changer son adresse IP garde l'appareil, son historique et vos scènes.

## Modes et courant forcé

- **Arrêt** : pas de charge. **Pause** : charge en pause (micrologiciel récent).
- **Normal** : charge au courant maximal réglé sur la SmartEVSE.
- **Intelligent** : suit le compteur réseau pour garder la maison sous sa limite.
- **Solaire** : charge sur le seul surplus solaire. Intelligent et Solaire demandent un compteur
  réseau : sans lui, la SmartEVSE les ignore, et Gladys affiche une erreur.

Le **courant forcé** impose le courant de charge, entre les courants minimal et maximal de la
SmartEVSE (6 à 16 A par défaut) ; **0** rend la main au mode. Le micrologiciel ne le prend qu'en
**Normal** et **Intelligent**, l'efface au passage en Solaire, et le refuse sur un nœud du partage
de puissance (réglez-le sur la maître). Chaque commande est relue : quand la SmartEVSE garde sa
valeur précédente, Gladys affiche la commande en rouge.

Passer en Normal, Intelligent ou Solaire déverrouille aussi une SmartEVSE verrouillée par son
lecteur RFID (le micrologiciel le fait) : évitez le widget sur un tableau de bord partagé avec des
invités si cela compte.

## Widget

Le widget **SmartEVSE** affiche la puissance et l'énergie de la session (le courant proposé sans
compteur de borne), l'état, la voiture, le mode, un courant forcé et une erreur ; avec un bouton
par autre mode (Arrêt demande confirmation) et, en Normal et Intelligent, un bouton **Courant** qui
demande les ampères (0 = automatique). Deux réglages masquent les boutons de mode et le bouton du
courant. Le bouton du courant demande Gladys 5.2.

## Déclencheurs de scène

- **SmartEVSE : voiture branchée**.
- **SmartEVSE : voiture débranchée**, avec l'énergie de la session (kWh, avec un compteur de
  borne).
- **SmartEVSE : charge terminée** : la voiture a cessé de consommer d'elle-même (batterie pleine,
  ou limite réglée dans la voiture), une fois par branchement. Une charge que la SmartEVSE arrête
  (Arrêt, Pause, pas assez de soleil, erreur) ne le déclenche pas.

Chacun donne le nom de la borne, et filtre par appareil. Aucun ne part à la première lecture après
un démarrage de l'intégration.

## Action de scène

**Régler le mode de la SmartEVSE** : Arrêt, Normal, Solaire, Intelligent ou Pause. Le courant forcé
n'a pas besoin d'action à lui : c'est une fonctionnalité de l'appareil, réglée par l'action
**Contrôler un appareil** de Gladys.

## Exemples de scènes

- Chaque jour à 22 h (heures creuses), **Régler le mode de la SmartEVSE → Normal** ; à 6 h, **→
  Solaire**.
- **SmartEVSE : charge terminée** → envoyer un message avec l'énergie chargée.
- Quand la puissance de la maison dépasse un seuil, contrôler l'appareil : **Courant forcé → 6 A**.

## Dépannage

- **« pas de réponse »** : vérifiez l'adresse IP, et que la page web de la SmartEVSE s'ouvre depuis
  un autre ordinateur. Gladys doit joindre le réseau de la SmartEVSE (pas de réseau invité, pas de
  VLAN isolé).
- **« pas comme une SmartEVSE v3 »** : un autre appareil répond à cette adresse, ou un très vieux
  micrologiciel : mettez la SmartEVSE à jour.
- **« ne donne pas son numéro de série »** : un vieux micrologiciel avec un préfixe MQTT
  personnalisé ; mettez la SmartEVSE à jour.
- **Intelligent ou Solaire refusé** : réglez d'abord un compteur réseau sur la SmartEVSE.
- **Courant forcé refusé** : passez en Normal ou Intelligent ; sur un nœud du partage de puissance,
  passez par la maître.
- Pour plus de détails, passez le niveau de log de l'intégration en `debug` (`LOG_LEVEL=debug`).

## Limites

- Une SmartEVSE par intégration. Dans un groupe de partage de puissance, ajoutez la maître (les
  nœuds la suivent).
- Ni charge différée, ni couleurs, ni RFID, ni réglages OCPP : l'intégration couvre l'usage
  quotidien.
- Le passage mono/triphasé (contacteur C2) et les réglages solaires restent sur la SmartEVSE.
- Développée sans le matériel, d'après le code du micrologiciel et une SmartEVSE simulée.
- Sans lien avec Stegen Electronics ni le projet SmartEVSE.
